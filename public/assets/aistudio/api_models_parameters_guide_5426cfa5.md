# 主流大模型 API 控制参数支持对比手册

> **适用范围**：覆盖指定模型清单全部 **34 个模型**（Anthropic Claude、DeepSeek、Google Gemini、OpenAI GPT / GPT-Image、SpaceXSI / xAI Grok）  
> **数据基准**：截至 **2026 年 12 月** 各厂商最新官方 API 文档与兼容接口规范

---

## 目录

- [一、 7 类控制参数说明](#一-7-类控制参数说明)
- [二、 全局总览对比表（同规则模型已合并）](#二-全局总览对比表同规则模型已合并)
- [三、 分系列参数详情与内部差异](#三-分系列参数详情与内部差异)
  - [1. Anthropic Claude 系列（11 个模型）](#1-anthropic-claude-系列11-个模型)
  - [2. DeepSeek 系列（2 个模型）](#2-deepseek-系列2-个模型)
  - [3. Google Gemini 4 系列（3 个模型）](#3-google-gemini-4-系列3-个模型)
  - [4. OpenAI GPT 文本/推理系列（8 个模型）](#4-openai-gpt-文本推理系列8-个模型)
  - [5. OpenAI GPT-Image 图像系列（7 个条目）](#5-openai-gpt-image-图像系列7-个条目)
  - [6. SpaceXSI / xAI Grok 系列（3 个模型）](#6-spacexsi--xai-grok-系列3-个模型)
- [四、 第 4 项（推理深度）跨平台对照速查](#四-第-4-项推理深度跨平台对照速查)
- [五、 统一接入 / 跨模型开发防 400 避坑清单](#五-统一接入--跨模型开发防-400-避坑清单)

---

## 一、 7 类控制参数说明

1. `temperature`：采样温度，控制随机性与创造性。
2. `top_p`：核采样（`0.0 ~ 1.0`），控制候选词概率累积阈值。
3. `presence_penalty` / `frequency_penalty`：新词鼓励/主题惩罚 与 重复惩罚（`-2.0 ~ 2.0`）。
4. `reasoning_effort`：推理深度 / 思考预算控制（如 `none` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max`）。
5. `max_tokens`：单次请求最大输出长度（含各厂商对 Responses API 改名、是否计入思考 token 的差异）。
6. `seed`：随机种子（整数），用于提高输出可复现性。
7. `response_format`：输出格式约束（如 `text`、`json_object`、`json_schema`）。

---

## 二、 全局总览对比表（同规则模型已合并）

> **符号说明**：`✓` 支持 ｜ `✗` 不支持（会报 400 或被忽略）｜ `⚠️` 有条件支持或与标准 OpenAI 字段/行为不同

| 模型分组（覆盖全部 34 个模型） | 1. `temperature` | 2. `top_p` | 3. `presence` / `frequency_penalty` | 4. `reasoning_effort`（推理控制与分级） | 5. `max_tokens`（上限与计入规则） | 6. `seed` | 7. `response_format` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Claude 4.6**<br>`claude-opus-4-6`<br>`claude-sonnet-4-6` | ⚠️ `2026-10-21` 版起报错 400；旧版仅关思考可用 | ⚠️ 新版报错 400；旧版开思考限 `0.95~1.0` | ✗ 原生无；兼容层静默忽略 | ⚠️ 原生用 `output_config.effort`：**`low / medium / high(默认) / max`**（无 `xhigh`）；OpenAI 兼容层静默忽略 `reasoning_effort` | ✓ **128K**（批处理 Beta 可至 **300K**）；**含思考** | ✗ 兼容层静默忽略 | ⚠️ 原生 `output_config.format`；兼容层**仅认 `json_schema` (`strict: true`)**，传 `json_object` 报 400 |
| **Claude 4.7/4.8 & 5 & 5.5 & Fable**<br>`claude-opus-4-7`, `4-8`<br>`claude-opus-5`, `5-5`<br>`claude-sonnet-5`, `5-5`<br>`claude-fable-5`, `5-1`, `5-2` | ✗ 禁用（新版报 400；旧版非默认报 400） | ✗ 禁用（新版报 400；旧版非 `0.99` 报 400） | ✗ 原生无；兼容层静默忽略 | ⚠️ 原生用 `output_config.effort`：全 **5 级**（`low / medium / high / xhigh / max`）；`opus-5-5` 默认 **`medium`**，其余默认 `high`；关思考规则见下文 | ✓ **128K**（Opus/Sonnet 批处理可 **300K**，Fable 仅 128K）；**含思考** | ✗ 兼容层静默忽略 | 同上（**仅支持 `json_schema`**，`json_object` 报 400） |
| **DeepSeek V4.1 Flash**<br>`deepseek-v4.1-flash`<br>`deepseek-v4.1-flash-1017` | ⚠️ 仅**非思考模式**生效；思考模式无效（不报错） | ⚠️ 仅**思考模式**生效（限 `0.95~1.0`）；非思考固定 `1.0` | ✗ 官方已废弃，传参无效 | ✓ 默认开启（`high`）：**`none(关) / low / high / max`**（兼容映射 `minimal→low`、`medium/xhigh→high`、`ultra→max`） | ✓ **384K**（省略时动态默认：`8K` 非思考 / `64K` 思考 / `128K` max） | ✗ 官方主接口未列入（仅部分三方网关透传） | ✓ Chat 支持 `text` / `json_object`（不支持 `json_schema`）；Responses 支持 `json_schema` |
| **Gemini 4**<br>`gemini-4-carbon`<br>`gemini-4-hydrogen`<br>`gemini-4-neon` | ✗ 已弃用（合法值静默忽略，越界报 400） | ✗ 已弃用（合法值静默忽略，越界报 400） | ✗ **不支持**（迁移必删，OpenAI 兼容端点报 400） | ⚠️ 原生 `thinking_level`（**不可关闭**）：`carbon` 支持 **`low / medium(默认) / high`**；`hydrogen/neon` 支持 **`low / medium / high(默认) / xhigh`** | ✓ 同步默认 **64K**（含思考）；后台 Long Decode 可达统一 **1M** 窗口 | ✓ 支持整数 | ✓ 支持 `json_object` 与 `json_schema`（原生 `response_mime_type` + `response_json_schema`） |
| **OpenAI 可关推理组**<br>`gpt-5.6-sol`, `gpt-5.6-terra`<br>`gpt-6-sol`, `gpt-6.1-terra` | ⚠️ 仅 **`effort="none"`** 时可用；开启推理须省略 | ⚠️ 仅 **`effort="none"`** 时可用；开启推理须省略 | ⚠️ 仅 `none` 非推理时可用；推理开启不支持 | ✓ **6 级**：**`none / low / medium(默认) / high / xhigh / max`**（无 `minimal`；Responses 另支持 `mode: "pro"`） | ✓ **128K**（含思考）；Chat 须用 `max_completion_tokens`，Responses 用 `max_output_tokens` | ⚠️ Chat 标记 **`Deprecated`**；Responses 无此字段 | ✓ 支持 `text` / `json_object` / `json_schema`（Responses 用 `text.format`） |
| **OpenAI 强制推理组**<br>`gpt-6-astra`, `gpt-6.1-sol`<br>`gpt-6.2-astra`, `gpt-6.2-sol` | ✗ 禁用，请求须移除 | ✗ 禁用，请求须移除 | ✗ 不支持 | ✓ **5 级**：**`low / medium(默认) / high / xhigh / max`**（传 `none` 直接报 **400**；支持 `mode: "pro"`） | ✓ **128K**（含思考）；同上 | ⚠️ Chat 标记 **`Deprecated`**；Responses 无此字段 | ✓ 同上（且工具调用**必须走 Responses API**） |
| **OpenAI GPT-Image 组**<br>`gpt-image-2`<br>`gpt-image-2.5`*, `-flare`, `-sunburst`<br>`gpt-image-2.6`*, `-flare`, `-sunburst` | ✗ 不支持 | ✗ 不支持 | ✗ 不支持 | ✗ 无（替代为 **`quality`** 与 `2.6` 新增 **`complexity`** 规划深度） | ✗ 不支持 | ✗ 官方端点不支持 | ✗ 旧 `response_format` 不可用；改用 **`output_format`**（`png/webp/jpeg`，`2.6` 增 `svg/gif`） |
| **SpaceXSI / xAI Grok**<br>`grok-4.5`, `grok-4.6`, `grok-4.7` | ✓ 接受 `0~2`，底层**静默封顶 `1.0`**（建议 `0.7`） | ✓ 接受 `0~1`，底层**静默封顶 `0.95`**（建议 `0.95`） | ✗ **不支持**（Chat 报 **400**，Responses 静默忽略） | ✓ **不可关闭**（传 `none` 报 **400**）：`4.5` 仅 **`low / medium / high(默认)`**；`4.6/4.7` 增 **`xhigh`** | ✓ Responses 默认 **128K**（无固定硬上限，受 500K 窗口限）；**仅计可见输出，不含思考** | ✓ 支持整数（Chat 兼容层） | ✓ 支持 `text` / `json_object` / `json_schema`（Responses 用 `text.format`） |

---

## 三、 分系列参数详情与内部差异

### 1. Anthropic Claude 系列（11 个模型）

涉及模型：`claude-opus-4-6`、`claude-sonnet-4-6`、`claude-opus-4-7`、`claude-opus-4-8`、`claude-opus-5`、`claude-opus-5-5`、`claude-sonnet-5`、`claude-sonnet-5-5`、`claude-fable-5`、`claude-fable-5-1`、`claude-fable-5-2`

* **1. `temperature` & 2. `top_p`（API 版本红线）**：
  * 自 **`anthropic-version: 2026-10-21`**（新版官方 Python 2.0 / TS 1.0 SDK 默认发送）起，Messages API 彻底移除 `temperature`、`top_p` 和 `top_k`。**任意模型只要传入这三个参数（哪怕传默认值 `1.0`）一律返回 400 错误**。
  * 若锁定旧版 API header（`2023-06-01`）：
    * `claude-opus-4-6`、`claude-sonnet-4-6`：关闭思考时支持 `temperature`（`0~1`）或 `top_p`（`0~1`，不可同时传）；开启思考后禁用 `temperature`，`top_p` 仅限 `0.95 ~ 1.0`。
    * `claude-opus-4-7` 及之后全部 9 个模型：不支持调节采样，传任何非默认值（`temperature != 1` 或 `top_p != 0.99`）或同时传两者均直接报 400。
* **3. `presence_penalty` / `frequency_penalty` & 6. `seed`**：
  * 全部 11 个模型均**不支持**。原生 Messages API 无此字段；通过 Anthropic 官方 OpenAI 兼容层调用时会被**静默忽略**。
* **4. 推理控制（原生 `output_config.effort` 与 `thinking`）**：
  * **字段注意**：Anthropic 官方 OpenAI 兼容端点会**静默忽略** `reasoning_effort`；原生接口需用 `output_config.effort` 配合 `thinking` 控制。
  * **各模型分级与关思考权限差异**：
    * **`claude-opus-4-6` / `claude-sonnet-4-6`**：仅支持 4 级（`low`、`medium`、`high`[默认]、`max`），**不支持 `xhigh`**。思考默认关闭，支持 `adaptive` 或已弃用的手动 `enabled` + `budget_tokens`。
    * **`claude-opus-4-7` / `claude-opus-4-8`**：支持 5 级（`low`、`medium`、`high`[默认]、`xhigh`、`max`）。思考默认关闭，仅支持 `adaptive` 或 `disabled`（传旧 `enabled` + `budget_tokens` 报 400）。
    * **`claude-sonnet-5`**：支持 5 级（默认 `high`）。思考默认开启，可在**任意** effort 下设 `thinking: {"type": "disabled"}`。
    * **`claude-opus-5`**：支持 5 级（默认 `high`）。思考默认开启，**仅在 `high` 及以下**允许 `disabled`（配 `xhigh`/`max` 报 400）。
    * **`claude-sonnet-5-5`**：支持 5 级（默认 `high`）。思考默认开启，**禁止传 `disabled`**（报 400），改为在 `high` 及以下支持 `thinking: {"type": "between_tools"}`（关闭前置思考，仅工具间输出更新）。
    * **`claude-opus-5-5`**：支持 5 级，但**默认级别是 `medium`**（其余模型均默认 `high`）。思考**强制始终开启**（传 `disabled` 或 `enabled` 均报 400）。
    * **`claude-fable-5` / `5-1` / `5-2`**：支持 5 级（默认 `high`）。思考**强制始终开启**（传 `disabled` 或 `enabled` 均报 400）。
  * *(补充：`fable-5-1`、`fable-5-2`、`opus-5-5`、`sonnet-5-5` 不支持强制工具调用 `tool_choice: any/tool`，传入报 400，须用 `auto`。)*
* **5. `max_tokens`**：原生 API 必填，同步请求最大输出均为 **128K**（思考 token 计入该限额）。使用 Message Batches API 配合 beta header `output-300k-2026-03-24` 时，Opus（`4.6~5.5`）与 Sonnet（`4.6~5.5`）上限可扩展至 **300K**（Fable 系列仍为 128K）。
* **7. `response_format`**：原生用 `output_config.format`（仅 `json_schema`）。Anthropic 官方 OpenAI 兼容层中 `response_format` **仅接受 `json_schema` 且 `strict: true`**，传 `json_object` 或 `text` 均直接报 400。

---

### 2. DeepSeek 系列（2 个模型）

涉及模型：`deepseek-v4.1-flash`、`deepseek-v4.1-flash-1017`

* **模型 ID 说明**：在 DeepSeek 官方 API 中统一使用 `model="deepseek-flash"`（当前指向 `DeepSeek-V4.1-Flash-1017`）；`deepseek-v4.1-flash` 与 `deepseek-v4.1-flash-1017` 常作为独立快照 ID 见于 OpenRouter、DeepInfra 等三方平台，二者参数逻辑一致。
* **1. `temperature`**：`0.0 ~ 2.0`（默认 `1.0`）。仅在**非思考模式**生效；思考模式（默认）下传参不报错但**无任何效果**。
* **2. `top_p`**：`> 0.0 ~ 1.0`（默认 `1.0`）。行为特殊——**仅在思考模式下生效**，且有效范围为 **`0.95 ~ 1.0`**（低于 `0.95` 自动截断为 `0.95`）；在非思考模式下固定为 `1.0`，自定义值被忽略。
* **3. `presence_penalty` / `frequency_penalty`**：官方均已标记为 **`deprecated`**，无论哪种模式传参均无效果。
* **4. `reasoning_effort`**：默认开启思考模式（默认 `high`）。
  * 原生支持 4 级：**`none`（关闭思考） / `low` / `high`（默认） / `max`**。
  * 兼容自动映射：`minimal` → `low`；`medium` / `xhigh` → `high`；`ultra` → `max`。
  * 亦可通过 `extra_body={"thinking": {"type": "enabled" | "disabled"}}` 控制（优先级高于 `reasoning_effort`）；Responses API 用 `reasoning.effort`，Anthropic 兼容格式用 `output_config.effort`。
* **5. `max_tokens`**：范围 `1 ~ 384K (393,216)`（1M 上下文窗口）。省略时的**动态默认值**：非思考模式 `8K`，思考模式 `64K`，当 `reasoning_effort="max"` 时默认 **`128K`**。
* **6. `seed`**：官方 Chat Completions 与 Responses API 请求体均未列入支持（部分三方推理网关可透传）。
* **7. `response_format`**：Chat Completions 支持 `text` 与 `json_object`（不支持 `json_schema`；若无法输出合法 JSON，API 会将其替换为纯空格）；Responses API（`/responses`）的 `text.format` 另支持 **`json_schema`**。

---

### 3. Google Gemini 4 系列（3 个模型）

涉及模型：`gemini-4-carbon`、`gemini-4-hydrogen`、`gemini-4-neon`

* **1. `temperature` & 2. `top_p`**：均已**停用/弃用**。合法范围自定义值会被静默忽略并附带弃用警告头；超出范围直接返回 400。
* **3. `presence_penalty` / `frequency_penalty`**：**明确不支持**。Gemini 4 官方迁移规范要求从请求中移除；通过 OpenAI 兼容端点传入会直接返回 **400 错误**。
* **4. `reasoning_effort`（原生 `thinking_level`）**：**不可关闭思考**（`none` 与原生 `minimal` 均不支持；OpenAI 兼容接口传 `minimal` 自动映射为 `low`）。不可与旧的 `thinking_budget` 同时传。
  * **`gemini-4-carbon`**：支持 3 级 **`low` / `medium`（默认） / `high`**（不支持 `xhigh`）。
  * **`gemini-4-hydrogen` & `gemini-4-neon`**：支持 4 级 **`low` / `medium` / `high`（默认） / `xhigh`**。
* **5. `max_tokens`（原生 `max_output_tokens`）**：输入+思考+输出共享 **1M（1,048,576）tokens 统一窗口**。同步单跳请求默认上限为 **64K（65,536）**；使用 Interactions API 的后台 Long Decode（`background=True`）最高可设至 `1,048,576 - input_tokens`。
* **6. `seed`**：**支持**（整数，用于提高可复现性，不保证绝对确定性）。
* **7. `response_format`**：**全面支持**。原生通过 `response_mime_type`（如 `application/json`）+ `response_json_schema` 控制；OpenAI 兼容端点支持 `json_object` 和 `json_schema`。

---

### 4. OpenAI GPT 文本/推理系列（8 个模型）

涉及模型：`gpt-5.6-sol`、`gpt-5.6-terra`、`gpt-6-sol`、`gpt-6.1-terra`、`gpt-6-astra`、`gpt-6.1-sol`、`gpt-6.2-astra`、`gpt-6.2-sol`

* **1, 2, 3（采样与惩罚参数）**：**推理开启时一律禁用**（不可传 `temperature`、`top_p`、`presence_penalty`、`frequency_penalty`）。
  * **组 A（可关闭推理）**——`gpt-5.6-sol`、`gpt-5.6-terra`、`gpt-6-sol`、`gpt-6.1-terra`：仅当**显式设置 `reasoning_effort="none"`** 时，才允许使用上述采样/惩罚参数。
  * **组 B（强制推理）**——`gpt-6-astra`、`gpt-6.1-sol`、`gpt-6.2-astra`、`gpt-6.2-sol`：永远处于推理状态，请求中必须彻底移除采样与惩罚参数。
* **4. `reasoning_effort`（Responses API 为 `reasoning.effort`）**：均**不支持 `minimal`**；在 Responses API 均支持独立维度 `reasoning.mode: "standard" | "pro"`。
  * **组 A**：支持 6 级 **`none` / `low` / `medium`（默认） / `high` / `xhigh` / `max`**。（注：在 Chat Completions 下使用 `tools` 时，`gpt-6-sol` 与 `gpt-6.1-terra` 要求设为 `none`，否则须改用 Responses API）。
  * **组 B**：仅支持 5 级 **`low` / `medium`（默认） / `high` / `xhigh` / `max`**，**传 `none` 直接返回 HTTP 400**（因此组 B 带 `tools` 时强制使用 Responses API）。
* **5. `max_tokens`**：8 个模型均为 **1.05M 上下文、128K（128,000）最大输出**（含推理 token）。Chat Completions API 须改传 **`max_completion_tokens`**，Responses API 传 **`max_output_tokens`**（旧 `max_tokens` 不兼容）。
* **6. `seed`**：OpenAI 在 Chat Completions 文档中已将其标为 **`Deprecated`**（已弃用）；Responses API 无此字段。
* **7. `response_format`**：全部支持 `text`、`json_object` 和 `json_schema`；Responses API 中字段名为 **`text.format`**。
* *(补充：`gpt-6.2-astra`、`gpt-6.2-sol` 不支持 Flex 服务层级，且多轮对话要求仅追加历史而不要改写前缀，以免丢弃推理状态。)*

---

### 5. OpenAI GPT-Image 图像系列（7 个条目）

涉及条目：`gpt-image-2`、`gpt-image-2.5`、`gpt-image-2.5-flare`、`gpt-image-2.5-sunburst`、`gpt-image-2.6`、`gpt-image-2.6-flare`、`gpt-image-2.6-sunburst`

* **模型 ID 注意**：OpenAI 官方 API 有效 model ID 为 `gpt-image-2`、`gpt-image-2.5-flare`、`gpt-image-2.5-sunburst`、`gpt-image-2.6-flare`、`gpt-image-2.6-sunburst`。**不带后缀的 `gpt-image-2.5` 和 `gpt-image-2.6` 并非官方直连 ID**（通常为第三方聚合渠道映射的别名）。
* **1, 2, 3, 5, 6**：全部**不支持**（走 `/v1/images/generations` 或 `/v1/images/edits` 端点，且 `2.6` 不支持直接作为主模型调 Responses API）。
* **4. 图像版推理/质量替代参数**：
  * **`quality`**：`gpt-image-2` 支持 `low / medium / high / auto`；**`2.5` 与 `2.6` 系列均支持 6 档 `low / medium / high / xhigh / max / auto(默认)`**。
  * **`complexity`**（仅 `2.6` 新增）：支持 **`low / medium / high`**，专门控制生成前构图规划的算力深度，独立于渲染画质 `quality`。（当 `output_format="svg"` 时还可用 `svg.reasoning`）。
* **7. `response_format`**：**已弃用且不支持**（GPT Image 固定返回 Base64，传 `response_format` 报错或不兼容）。必须改用 **`output_format`**：`2` 和 `2.5` 支持 `png`（默认）、`webp`、`jpeg`；`2.6` 新增原生 **`svg`** 与动态 **`gif`**。

---

### 6. SpaceXSI / xAI Grok 系列（3 个模型）

涉及模型：`grok-4.5`、`grok-4.6`、`grok-4.7`

*(官方主推 **Responses API (`/v1/responses`)**，Chat Completions 已列为 deprecated/legacy 且多轮会丢弃密文推理上下文。)*

* **1. `temperature` & 2. `top_p`**：支持但存在**静默封顶机制**。`temperature` 接受 `0~2` 但底层**封顶 `1.0`**；`top_p` 接受 `0~1` 但底层**封顶 `0.95`**。超出不会报错，Responses API 响应会回显封顶后的实际值（官方强烈建议使用 `temperature=0.7, top_p=0.95`）。
* **3. `presence_penalty` / `frequency_penalty`**：**全部不支持**（推理模型同样不支持 `stop`）。Chat Completions 传入报 **400**；Responses API 传入会被**静默忽略**。
* **4. `reasoning_effort`（Responses API 为 `reasoning.effort`）**：**不可关闭推理**（这 3 个模型传 `none` 均报 **400**）。
  * **`grok-4.5`**：支持 **`low` / `medium` / `high`（默认）**（传入 `xhigh` 会被当作 `high` 处理）。
  * **`grok-4.6` & `grok-4.7`**：支持 **`low` / `medium` / `high`（默认） / `xhigh`**（`4.7` 在 Responses API 下会自动默认返回 `encrypted_content`）。
* **5. `max_tokens`（Responses API 为 `max_output_tokens`）**：500K 上下文窗口，无固定低于窗口的输出硬上限，Responses API 省略时默认 **`128,000`**。**注意：该参数仅限制最终可见正文输出长度，思考与工具调用 token 不占用此配额**。
* **6. `seed`**：支持整数（Chat Completions / 兼容接口 best-effort 确定性采样）。
* **7. `response_format`**：全部支持 `text`、`json_object` 和 `json_schema`（Responses API 使用 `text.format`）。

---

## 四、 第 4 项（推理深度）跨平台对照速查

| 模型 | 对应原生参数名 | 支持的级别值（含默认值） | 是否允许关闭推理 |
| :--- | :--- | :--- | :--- |
| `claude-opus-4-6`, `claude-sonnet-4-6` | `output_config.effort` | `low` / `medium` / **`high`** / `max` | ✓（默认关，可设 `disabled`） |
| `claude-opus-4-7`, `claude-opus-4-8` | `output_config.effort` | `low` / `medium` / **`high`** / `xhigh` / `max` | ✓（默认关，可设 `disabled`） |
| `claude-sonnet-5` | `output_config.effort` | `low` / `medium` / **`high`** / `xhigh` / `max` | ✓（任意 effort 可设 `disabled`） |
| `claude-opus-5` | `output_config.effort` | `low` / `medium` / **`high`** / `xhigh` / `max` | ⚠️ 仅 `high` 及以下可设 `disabled` |
| `claude-sonnet-5-5` | `output_config.effort` | `low` / `medium` / **`high`** / `xhigh` / `max` | ✗ 禁 `disabled`（仅 `high` 及以下可用 `between_tools`） |
| `claude-opus-5-5` | `output_config.effort` | `low` / **`medium`** / `high` / `xhigh` / `max` | ✗ 强制开启 |
| `claude-fable-5`, `5-1`, `5-2` | `output_config.effort` | `low` / `medium` / **`high`** / `xhigh` / `max` | ✗ 强制开启 |
| `deepseek-v4.1-flash`, `-1017` | `reasoning_effort` | `none` / `low` / **`high`** / `max`（兼容映射其他档） | ✓（`none` 或 `thinking: disabled`） |
| `gemini-4-carbon` | `thinking_level` | `low` / **`medium`** / `high` | ✗ 不可关闭 |
| `gemini-4-hydrogen`, `gemini-4-neon` | `thinking_level` | `low` / `medium` / **`high`** / `xhigh` | ✗ 不可关闭 |
| `gpt-5.6-sol`, `5.6-terra`, `6-sol`, `6.1-terra` | `reasoning.effort` | `none` / `low` / **`medium`** / `high` / `xhigh` / `max` | ✓（`none`） |
| `gpt-6-astra`, `6.1-sol`, `6.2-astra`, `6.2-sol` | `reasoning.effort` | `low` / **`medium`** / `high` / `xhigh` / `max` | ✗（传 `none` 报 400） |
| `grok-4.5` | `reasoning.effort` | `low` / `medium` / **`high`**（`xhigh` 按 `high` 处理） | ✗（传 `none` 报 400） |
| `grok-4.6`, `grok-4.7` | `reasoning.effort` | `low` / `medium` / **`high`** / `xhigh` | ✗（传 `none` 报 400） |
| `gpt-image-2` / `2.5-*` / `2.6-*` | `quality` / `complexity` | `quality`（`2` 到 `high`，`2.5/2.6` 到 `max`）；`2.6` 另增 `complexity`（`low/med/high`） | —（图像模型无思考开关） |

---

## 五、 统一接入 / 跨模型开发防 400 避坑清单

1. **默认剥离 `temperature`、`top_p`、`presence_penalty`、`frequency_penalty`**：
   * 在 Claude（`4.7+` 全系及 `2026-10-21` 新版接口）、Gemini 4、OpenAI 推理模式（未显式设 `none`）、Grok（禁 penalties）上透传这些通用默认字段，都会直接导致 **HTTP 400** 或异常警告。
2. **不要将 `reasoning_effort="none"` 作为全平台通用的“关闭思考”开关**：
   * 仅 DeepSeek V4.1 Flash 与 OpenAI 的 `gpt-5.6-*` / `gpt-6-sol` / `gpt-6.1-terra` 接受 `"none"`；OpenAI 强制推理组、Gemini 4 全系、Grok `4.5~4.7` 传 `"none"` 均报 **400**。
3. **警惕 `xhigh` 缺口**：
   * `claude-opus-4-6`、`claude-sonnet-4-6`、`gemini-4-carbon`、`grok-4.5` 与 `deepseek-v4.1-flash` 均无法原生启用 `xhigh`（部分直接报 400，部分自动退化为 `high`）。
4. **注意 `response_format` 的平台分歧**：
   * Anthropic 官方 OpenAI 兼容层**拒收 `json_object`**（报 400），仅认 `json_schema` (`strict: true`)；而 DeepSeek Chat Completions 恰恰**只认 `json_object`**（拒收 `json_schema`），需要按目标模型做路由分流。
5. **图像端点参数彻底隔离**：
   * `gpt-image-*` 严禁携带 `response_format`、`max_tokens` 等文本参数，应单独映射为 `output_format`、`quality` 与（`2.6` 专属的）`complexity`。