---
title: Plume 使用示例
version: 0.4.0
---

# Plume 使用指南

[toc]

---

## 1. 标题与正文

### 这是三级标题

#### 这是四级标题

- 语法：`# 一级` ~ `###### 六级`（行首 `#` 后敲空格生效）
- 快捷键：`Ctrl+1` ~ `Ctrl+6`（标题）、`Ctrl+0`（正文）、`Ctrl+Alt+[` / `Ctrl+Alt+]`（折叠/展开章节）、`/h1` `/h2` `/h3`
- 自动编号：`F10` → 主题 → 开启「标题自动编号」（同步生效于编辑区与 HTML / PDF / 公众号导出）

---

## 2. 行内格式

- **加粗** —— 写法：`**加粗**` ｜ 快捷键：`Ctrl+B`
- *斜体* —— 写法：`*斜体*` ｜ 快捷键：`Ctrl+I`
- ~~删除线~~ —— 写法：`~~删除线~~` ｜ 快捷键：`Ctrl+Shift+X`
- `行内代码` —— 写法：`` `行内代码` `` ｜ 快捷键：`Ctrl+E`
- **`粗体代码`** —— 写法：`` **`粗体代码`** ``
- ==高亮文本== —— 写法：`==高亮文本==`
- X^2^ / H~2~O —— 写法：`X^2^` / `H~2~O`
- <kbd>Ctrl</kbd> + <kbd>S</kbd> —— 写法：`<kbd>Ctrl</kbd> + <kbd>S</kbd>`
- <u>下划线</u> / <mark>HTML 高亮</mark> —— 写法：`<u>下划线</u>` / `<mark>HTML 高亮</mark>`
- <span style="color: #d9534f; font-weight: 600;">自定义颜色与字重</span> —— 写法：`<span style="color: #d9534f; font-weight: 600;">文字</span>`

<center>居中显示的整行文本</center>

- 居中写法：`<center>居中显示的整行文本</center>`
- 效率键：在 `**`、`` ` ``、`$`、`()`、`[]` 内按 `Tab` 跳出闭合符

---

## 3. 列表与任务清单
- 无序列表项
  - 嵌套子项

1. 有序列表第一项
2. 有序列表第二项

- [x] 已完成任务（直接点击勾选框切换）
- [ ] 待办任务
```markdown
- 无序列表项
  - 嵌套子项

1. 有序列表第一项
2. 有序列表第二项

- [x] 已完成任务
- [ ] 待办任务
```

- 快捷键：`Tab`（缩进）、`Shift+Tab`（反缩进）、`Shift+Enter`（软换行）、`/ul` `/ol` `/task`

---

## 4. 引用与提示框（Callout）

> 普通引用
> 1
> > 嵌套引用

> [!NOTE]
> 普通提示说明

> [!TIP]
> 实用技巧建议

> [!IMPORTANT]
> 关键注意事项

> [!WARNING]
> 风险警告提醒

> [!CAUTION]
> 高风险操作警示

```markdown
> 普通引用
> > 嵌套引用

> [!NOTE]
> 普通提示说明
```

- 快捷键：`/quote` `/note` `/tip` `/warning`（空引用行按 `Backspace` 退出）

---

## 5. 代码块

```javascript
function greet(name) {
  return `Hello, ${name}!`;
}
```

````markdown
```js
function greet(name) {
  return `Hello, ${name}!`;
}
```
````

- 快捷键：`Ctrl+Shift+K`、`/code`、`Ctrl+A`（先选当前块，再按全选整篇）
- 语言切换：支持 118+ 种编程语言；光标进入代码块后点击右上角语言徽章可实时搜索切换

---

## 6. Mermaid 图表

```mermaid
flowchart LR
  A[编写 Markdown] --> B{导出}
  B --> C[PDF / DOCX / HTML]
  B --> D[公众号富文本]
```

````markdown
```mermaid
flowchart LR
  A[编写 Markdown] --> B{导出}
  B --> C[PDF / DOCX / HTML]
  B --> D[公众号富文本]
```
````

- 快捷键：`/mermaid`（图表支持交互缩放与拖拽平移）

---

## 7. 数学公式（KaTeX）

行内公式：$E = mc^2$

$$
\int_{-\infty}^{+\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

```markdown
行内公式：$E = mc^2$

$$
\int_{-\infty}^{+\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$
```

- 快捷键：`Ctrl+Shift+M`、`/math`

---

## 8. 表格

| 左对齐 | 居中对齐 | 右对齐 |
| :--- | :---: | ---: |
| 项目 A | `a|b` | 120 |
| 项目 B | **加粗** | 340 |

```markdown
| 左对齐 | 居中对齐 | 右对齐 |
| :--- | :---: | ---: |
| 项目 A | `a\|b` | 120 |
| 项目 B | **加粗** | 340 |
```

- 快捷键：`Ctrl+Shift+T`、`/table`
- 格内编辑：`Tab` / `Shift+Tab`（左右切格）、`Enter` / `Alt+Enter`（下/上切行）、`Shift+Enter`（格内换行）、`Esc`（取消）
- 拖拽与源码：表头竖线拖拽调宽，第一列左缘拖选多行，右键整行/整列操作或「编辑表格源码」（表格左右留白拖拽与跨表拖选不会误切源码）

---

## 9. 链接、锚点与脚注

[Plume 仓库](https://github.com/LeftAndBlue/plume) ｜ [跳到目录](#plume-使用指南) ｜ 脚注示例[^demo]

[^demo]: 这里是脚注说明内容。

```markdown
[Plume 仓库](https://github.com/LeftAndBlue/plume)
[跳到目录](#plume-使用指南)
[本地文档](./README.md#章节锚点)
脚注示例[^demo]

[^demo]: 这里是脚注说明内容。
```

- 快捷键：`Ctrl+K`（插入链接；选中文字直接 `Ctrl+V` 贴网址自动生成）、`Ctrl+点击`（阅读模式下直接左键打开外链、跳页内标题或打开本地 `.md` 文档，配合 `Alt+←` 返回）
- 自动补全：输入 `](#` 联想当前文档标题锚点；输入 `[[` 或 `](./` 联想工作区 `.md` 文档并生成相对链接；脚注卡片右侧点击 `↩ 返回` 跳回正文引用处

---

## 10. 图片

![Plume Logo](src-tauri/icons/128x128.png){width=96 align=center}

```markdown
![Plume Logo](src-tauri/icons/128x128.png){width=96 align=center}
```
![](<https://imgbed.czmhello.dpdns.org/file/picture/1782712028050_【彼岸图网】湖面_蓝色的列车_白云_1920x720高清车机壁纸.jpg>){align=center}

- 操作：悬停图片顶部浮出快捷条（左/中/右对齐、`50% / 75% / 100%` 缩放、灯箱预览、编辑语法、删除）；`双击图片`（大图灯箱预览）、拖拽右下角调整宽度；粘贴 URL 或直接粘贴微信截图即可插入
- 冗余清理：`F10` → 图床 →「扫描并清理未引用图片」（勾选后安全移入系统回收站）

---

## 11. 折叠详情块

<details>
<summary>点击展开详细内容</summary>

这里是被折叠的正文，双击正文或点右上角「源码」可编辑。
</details>

```markdown
<details>
<summary>点击展开详细内容</summary>

这里是被折叠的正文。
</details>
```

- 快捷键：`/details`

---

## 12. 文首信息、目录、分割线与 Emoji

😄 🚀 👍（输入 `:smile:` `:rocket:` `:+1:` 自动补全/替换）
```markdown
---
title: Plume 使用示例
version: 0.4.0
---

[toc]

---
```

- 快捷键：`/toc`、`/hr`、`:关键词`

---

## 13. 写作效率与工作区操作

- **富文本粘贴**：从网页、飞书、Notion、Word 复制内容直接 `Ctrl+V` 自动转为 Markdown（`Ctrl+Shift+V` 贴纯文本）
- **悬浮查找替换**：`Ctrl+F` 在右上角浮出单行查找条并实时显示 `当前 / 总数`；`Ctrl+H` 展开替换行（支持 `Aa` / 整词 / 正则）
- **标签栏**：点 `+` 新建空白内存标签（保存时再选路径）；支持拖拽重排、中键关闭；右键「固定标签」后归组左侧防止误关
- **文件树**：顶部根目录栏右侧按钮可按「名称 / 修改时间」升降序切换；拖拽文件悬停折叠目录自动展开并移动
- **专注与阅读模式**：`F8` 开启纵向毛玻璃渐隐专注模式；点击底部状态栏书本图标进入纯阅读只读模式

---

## 14. 全局快捷键

| 操作 | 快捷键 |
| --- | --- |
| 新建 / 打开 / 保存 / 另存为 | `Ctrl+N` / `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` |
| 快速打开 / 命令面板（加 `>` 搜命令） | `Ctrl+Shift+P` |
| 导出 PDF | `Ctrl+P` |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Shift+Z`（或 `Ctrl+Y`） |
| 富文本粘贴转 Markdown / 粘贴为纯文本 | `Ctrl+V` / `Ctrl+Shift+V` |
| 复制为 Markdown | `Ctrl+Shift+C` |
| 页内查找 / 页内替换 / 跨文件搜索替换 | `Ctrl+F` / `Ctrl+H` / `Ctrl+Shift+F` |
| 源代码模式 | `Ctrl+/` |
| 专注模式 / 打字机模式 | `F8` / `F9` |
| 文件树 / 大纲侧栏 | `Ctrl+Shift+E` / `Ctrl+Shift+1` |
| 字号放大 / 缩小 / 重置 | `Ctrl+=` / `Ctrl+-` / `Ctrl+Shift+0`（或 `Ctrl+滚轮`） |
| 光标后退 / 前进（跨文件有效） | `Alt+←` / `Alt+→` |
| 菜单栏 / 快捷键一览 | `F10`（`Alt+F/V/I/T/H`） / `F1` |
