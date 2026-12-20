//! 在线主题库远端拉取命令：经 Rust reqwest + Windows 系统代理请求 `registry.json` 与主题 CSS，
//! 绕过前端 CSP `connect-src` 限制，同时对 URL 协议与响应体积做严格边界校验。

use serde::Serialize;
use std::time::Duration;

const MAX_REGISTRY_JSON_BYTES: usize = 2 * 1024 * 1024;
const MAX_THEME_CSS_BYTES: usize = 512 * 1024;
const REQUEST_TIMEOUT_SECS: u64 = 12;

#[derive(Serialize)]
pub struct RegistryFetchResult {
    pub base_url: String,
    pub json: String,
}

pub(crate) fn validate_registry_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("主题库地址为空".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|e| format!("无效的主题库 URL：{e}"))?;
    match parsed.scheme() {
        "https" => Ok(parsed),
        "http" => {
            let host = parsed.host_str().unwrap_or("");
            if host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost") {
                Ok(parsed)
            } else {
                Err("仅允许 HTTPS 协议（本地调试可使用 http://127.0.0.1 或 http://localhost）".to_string())
            }
        }
        other => Err(format!("不支持的协议：{other}://（仅允许 HTTPS）")),
    }
}

pub(crate) fn normalize_base_url(raw: &str) -> Result<String, String> {
    let mut s = raw.trim().trim_end_matches('/').to_string();
    if s.to_ascii_lowercase().ends_with("/registry.json") {
        let new_len = s.len() - "/registry.json".len();
        s.truncate(new_len);
        s = s.trim_end_matches('/').to_string();
    }
    validate_registry_url(&s)?;
    Ok(s)
}

fn build_client() -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .user_agent(format!("Plume/{}", env!("CARGO_PKG_VERSION")));
    if let Some(proxy_url) = crate::read_system_proxy() {
        if let Ok(proxy) = reqwest::Proxy::all(proxy_url.as_str()) {
            builder = builder.proxy(proxy);
        }
    }
    builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败：{e}"))
}

async fn fetch_text_bounded(
    client: &reqwest::Client,
    url: &reqwest::Url,
    max_bytes: usize,
) -> Result<String, String> {
    let mut resp = client
        .get(url.clone())
        .send()
        .await
        .map_err(|e| format!("请求失败：{e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    if let Some(len) = resp.content_length() {
        if len > max_bytes as u64 {
            return Err(format!("响应体积超过上限（{len} > {max_bytes} 字节）"));
        }
    }

    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("读取响应失败：{e}"))? {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err(format!("响应体积超过上限（{max_bytes} 字节）"));
        }
        buf.extend_from_slice(&chunk);
    }

    String::from_utf8(buf).map_err(|_| "响应不是有效的 UTF-8 文本".to_string())
}

pub async fn fetch_registry(urls: Vec<String>) -> Result<RegistryFetchResult, String> {
    if urls.is_empty() {
        return Err("未提供主题库源地址".to_string());
    }
    let client = build_client()?;
    let mut errors: Vec<String> = Vec::new();

    for raw in urls {
        let base_url = match normalize_base_url(&raw) {
            Ok(b) => b,
            Err(e) => {
                errors.push(format!("{raw}: {e}"));
                continue;
            }
        };
        let index_str = format!("{base_url}/registry.json");
        let index_url = match validate_registry_url(&index_str) {
            Ok(u) => u,
            Err(e) => {
                errors.push(format!("{index_str}: {e}"));
                continue;
            }
        };

        match fetch_text_bounded(&client, &index_url, MAX_REGISTRY_JSON_BYTES).await {
            Ok(json) => {
                let valid = serde_json::from_str::<serde_json::Value>(&json)
                    .ok()
                    .and_then(|v| v.get("themes").and_then(|t| t.as_array()).map(|_| true))
                    .unwrap_or(false);
                if !valid {
                    errors.push(format!("{base_url}: 索引格式无效（缺少 themes 数组）"));
                    continue;
                }
                return Ok(RegistryFetchResult { base_url, json });
            }
            Err(e) => {
                errors.push(format!("{base_url}: {e}"));
            }
        }
    }

    Err(format!("全部主题库镜像均无法访问：{}", errors.join("；")))
}

pub async fn fetch_css(urls: Vec<String>) -> Result<String, String> {
    if urls.is_empty() {
        return Err("未提供主题 CSS 下载地址".to_string());
    }
    let client = build_client()?;
    let mut errors: Vec<String> = Vec::new();

    for raw in urls {
        let parsed = match validate_registry_url(&raw) {
            Ok(u) => u,
            Err(e) => {
                errors.push(format!("{raw}: {e}"));
                continue;
            }
        };
        match fetch_text_bounded(&client, &parsed, MAX_THEME_CSS_BYTES).await {
            Ok(css) => {
                if css.trim().is_empty() {
                    errors.push(format!("{raw}: 主题 CSS 内容为空"));
                    continue;
                }
                return Ok(css);
            }
            Err(e) => {
                errors.push(format!("{raw}: {e}"));
            }
        }
    }

    Err(format!("下载主题 CSS 失败：{}", errors.join("；")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_validation_and_normalization() {
        assert!(validate_registry_url("https://cdn.jsdelivr.net/gh/LeftAndBlue/plume-themes@main").is_ok());
        assert!(validate_registry_url("http://127.0.0.1:4173/registry.json").is_ok());
        assert!(validate_registry_url("http://localhost:4173").is_ok());
        assert!(validate_registry_url("http://example.com/themes").is_err());
        assert!(validate_registry_url("file:///C:/themes/registry.json").is_err());
        assert!(validate_registry_url("").is_err());

        assert_eq!(
            normalize_base_url("https://leftandblue.github.io/plume-themes/registry.json").unwrap(),
            "https://leftandblue.github.io/plume-themes"
        );
        assert_eq!(
            normalize_base_url("http://127.0.0.1:4173///").unwrap(),
            "http://127.0.0.1:4173"
        );
        assert!(normalize_base_url("http://evil.com/registry.json").is_err());
    }
}
