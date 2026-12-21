use crate::pandoc::{run_command_with_timeout, MAX_PROCESS_OUTPUT_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportHookRequest {
    pub command: String,
    pub work_dir: Option<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub timeout_secs: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportHookResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
}

pub fn run_export_hook(req: ExportHookRequest) -> Result<ExportHookResult, String> {
    let command = req.command.trim();
    if command.is_empty() {
        return Err("钩子命令不能为空".to_string());
    }

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", command]);
        c
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };

    if let Some(dir) = req
        .work_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let p = Path::new(dir);
        if p.is_dir() {
            cmd.current_dir(p);
        }
    }

    // 纵深防御：仅允许透传 PLUME_* 环境变量，禁止覆盖 PATH / COMSPEC 等关键系统变量。
    for (k, v) in &req.env {
        let key = k.trim();
        if key.starts_with("PLUME_")
            && key
                .chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
        {
            cmd.env(key, v);
        }
    }

    let timeout_secs = req.timeout_secs.unwrap_or(30).clamp(5, 120);
    let out = run_command_with_timeout(
        cmd,
        Duration::from_secs(timeout_secs),
        MAX_PROCESS_OUTPUT_BYTES,
    )?;

    Ok(ExportHookResult {
        exit_code: out.exit_code,
        stdout: out.stdout,
        stderr: out.stderr,
        duration_ms: out.duration_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hook_runs_with_plume_env_and_filters_unsafe_env() {
        let mut env = HashMap::new();
        env.insert("PLUME_NAME".to_string(), "hello-plume".to_string());
        env.insert("EVIL_TEST_VAR".to_string(), "should-not-pass".to_string());

        #[cfg(target_os = "windows")]
        let cmd = "echo %PLUME_NAME%:%EVIL_TEST_VAR%".to_string();
        #[cfg(not(target_os = "windows"))]
        let cmd = "echo \"$PLUME_NAME|$EVIL_TEST_VAR\"".to_string();

        let res = run_export_hook(ExportHookRequest {
            command: cmd,
            work_dir: None,
            env,
            timeout_secs: Some(5),
        })
        .unwrap();
        assert_eq!(res.exit_code, 0);
        assert!(res.stdout.contains("hello-plume"), "stdout={}", res.stdout);
        assert!(
            !res.stdout.contains("should-not-pass"),
            "non-PLUME env leaked: {}",
            res.stdout
        );
    }

    #[test]
    fn hook_returns_nonzero_exit_code_and_stderr() {
        #[cfg(target_os = "windows")]
        let cmd = "echo boom 1>&2 & exit /b 7".to_string();
        #[cfg(not(target_os = "windows"))]
        let cmd = "echo boom >&2; exit 7".to_string();

        let res = run_export_hook(ExportHookRequest {
            command: cmd,
            work_dir: None,
            env: HashMap::new(),
            timeout_secs: Some(5),
        })
        .unwrap();
        assert_eq!(res.exit_code, 7);
        assert!(res.stderr.contains("boom"), "stderr={}", res.stderr);
    }
}
