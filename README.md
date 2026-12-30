# dsh-warp-prism（折跃棱镜）

**En Taro Tassadar!!! 大肥鱼不再亲征 —— 它升起折跃棱镜，把整支部队折跃到战场，探机在前线闷头干，执政官只负责养膘。**

DSH 只当折跃门，活全折跃给本地 CLI 探机（Probe：你的机械哨兵，如 `pi` / `omp` / `codex` / `kilo` / `claude`）。DSH 端只负责开门与搬运，整套加速以 `omp` 为例，同等任务 10 倍以上；干完自动折跃回来继续聊。探机在前线闷头干——你的水晶塔（会话）不会断，探机的记忆也不会丢。

插件**把活交给探机**，不再带独立 preset：模式分三态——**关闭**（普通会话，不注入折跃 persona）、**相位**（默认，保留工具、把能交给探机的活交给探机）、**运输**（只开门、锁工具，走独立模型与思考强度）。设置页定新会话的缺省模式，会话右侧「折跃棱镜」页可按会话单独覆盖。原生与各插件 preset 都适配。塔台式拆解/多线调度交给专门的编排插件（如 dsh-chief），这里不做。

## 星灵设定对照（给没打过星际的新执政官）

| 本插件词 | 星灵出处 | 一句话人话 |
|---|---|---|
| 关闭（缺省可设） | 折跃棱镜未展开 | 普通会话：不注入折跃 persona，DSH 照常自己干活（`warp_probe` 仍可手动调用） |
| 相位（默认缺省） | 相位模式：实体可以穿过障碍、攻击能力全开 | DSH 解锁全部工具，但只有「只能用 DSH 干的活」才出手；其余一律交给探机。多路复审只在相位生效 |
| 运输（会话级切换） | 折跃棱镜/折跃门：把部队瞬间送到战场 | 在会话右栏切到运输：整句话原样甩给探机，DSH 不插手（工具被锁死），并改用运输自己的模型/思考强度 |
| 卡拉（运输会话） | 同生共死 / 各过各的：折跃门掐断，战场上的探机一起停 | 保留=DSH 停则探机被中止（省 token，上下文保留下次续）；斩断=DSH 停不影响 CLI 探机 |
| 卡拉（相位会话） | 灵能链接：星灵通过卡拉共享感知 | 保留=同会话探机互通进度（派发时带上其它探机进展摘要）；斩断=各干各的互不通报 |
| 探机 Probe | 神族基础工人：采集水晶、建建筑、啥杂活都干 | 跑任务的命令行助手，脏活累活全归它 |
| 多路复审 lanes | 多线侦察：派几路探机分别探，票数够了才定罪 | 同一目标派多台探机独立审查，≥2 路同判才算真问题 |

## 特性

- **三态模式**（设置页定缺省，右栏按会话覆盖，记录在 `transport-sessions.json`）：
  - **关闭 off**：不注入折跃 persona，普通会话；切回相位/运输即恢复。
  - **相位 phasing（默认）**：不限制工具，DSH 保留全部能力；但只有「只能用 DSH 干的活」才出手（如操作 DSH 专属面板/服务），其余一律交给探机——探机是带完整上下文与全工具集的完整 agent，不是子代理，不因为手里有工具就替它干活。相位 persona 注入任何 preset 的会话（原生与各插件 preset）；subagent 子会话不注入。**多路复审只在相位模式显示与生效**。
  - **运输 transport**：在会话右侧「折跃棱镜」页切到运输，只作用于该会话：工具被 restrict 硬禁到只剩 `warp_probe` + `ask_user_question`（执政官只管开门，不许亲自下场）；切回相位/关闭即解锁。
  - **运输的独立模型与思考强度**：设置页放缺省（新会话的运输三元组也由此拷贝），右栏可按会话单独改（新开启运输的会话各拷贝一份缺省）。首选项「跟会话」= 沿用会话自己的，其后是 DSH 当前能提供的 providers + models + 思考强度档位（与官方模型选择器同一份目录）。开启运输时切换；关闭时只解锁工具、保留运输期间设置的模型与思考强度，且不改动账号的默认模型；只指定思考强度、模型跟会话也可以（同一模型、更低档位）。
  - 三种模式下都可指定**默认探机**（卡片头「设为默认」），模型省略 `probe` 时直接转给它。
- **卡拉（语义随会话是否运输而变）**：
  - **运输会话**：保留（默认）= **同生共死**，DSH 取消即中止探机；斩断 = 各过各的，DSH 停 CLI 探机照跑。保留档下已吐输出照常提 session id 写映射不断联。**内置 `pi` 恒等同「保留」**（SDK 进程内运行，DSH 停必然一起停；斩断只对 `omp` 等 CLI 子进程有效）。
  - **其余会话**：保留（默认）= **探机互通进度**——每次派发把同会话其它探机的进展摘要（`progress.json`，最多 12 条 × 400 字）附在任务前；斩断 = 各干各的，互不通报。**多路复审开启时卡拉自动斩断**（本会话或设置项任一开启即算），lane 之间不共享进度以免互相污染；设置页卡拉行会显示该提示。
- **折跃加速**：DSH 端只做折跃门，建议用免费/本地/快速/小/便宜模型，思考强度越低越好（最好 off）；重活全在探机侧。
- **探机的模型与思考强度：不归本插件管（强烈建议用 magpie 这类软件统一管理）**。插件不提供每探机的模型/思考强度配置项，也不往 CLI 透传 `--model` / `--thinking`；探机用自己配置文件里的默认（`omp` 的 `~/.omp/agent/config.yml` 模型角色、`pi` 的 `~/.pi/agent` 模型角色、`kilo`/`claude` 各自的 settings）。**强烈建议**用 magpie 这类统一管理本地 CLI 模型/思考强度的软件来切换，插件只管"派给谁"，不管"用什么模型、想多深"。运输状态下 DSH 这一侧用的模型/思考强度由本插件管（见「运输的独立模型与思考强度」）。
- **折跃省流（建议关的插件）**：restrict 只禁得住工具，禁不住各插件的被动注入（`agent/pre-step` 记忆召回、`llm/stream` 压缩拦截、system prompt 段），开了就是每轮烧 token。折跃本就 0 上下文，建议关掉 `billion-context`、dsh-prime-memory（`dsh-memory`）这类压缩/记忆插件。本插件管不了别的 bundle 开关，只能手动。
- **pi 计划模式（显式声明才进）**：pi 走 SDK 时**默认全功能**（可读可写可执行）。是否进计划模式由**插件代码判定用户的显式声明**（不依赖 DSH 交的模型，运输模式常是最便宜的模型）：消息以 `/plan` 开头（半角/全角斜杠，前缀会被剥离后再转交），或命中保守词表（`先出个方案`、`只给计划`、`先别改代码`、`不要动代码`、`方案：…`、`plan only`）时，自动进只读计划模式（`edit`/`write` 关闭、bash 只读白名单、先给编号方案）；用户批准后**正常派发（不带这些声明）**即自动退出只读、执行落地。模型显式传 `plan: true` 也会被采纳，但不是必需。依赖 pi 的 `plan-mode` 扩展（已装到 `~/.pi/agent/extensions/plan-mode/`），缺失时自动退回普通模式。用户侧没有任何「计划开关」。
- **探机**：`pi` 是内置探机（`builtin: true`，卡片标「内置」排 #1）：不可删、不可改名、不可停用，只留代理开关；每次启动按目录覆写 `agents.d/pi.yml`。折跃未指定 probe 时默认走 pi（显式设默认后跟显式）。pi 走 **SDK 直调**（`lib/pi-sdk.js`：in-process `createAgentSession`，不 `spawn`；续轮 `SessionManager.findById`；认证只读你自己的 `~/.pi/agent/auth.json`，插件不注入 key、不选模型）。`omp` 等保持 CLI spawn，并按需注入 **MCP 桥**（`warp_state/warp_steer/warp_local` 三工具，pi 与 omp 同源）。其余本机 CLI 在设置页点「添加」扫描加入，走 `warp_probe` 分发（`probe` 参数选探机）；探机名称可留空跟 CLI 自带名，也可自定义/重命名。
- **可选探机只认已启用**：`warp_probe` 的 `probe` 只列 `enabled` 里的探机，未启用的探机模型看不见也选不到（硬拒绝：未知 id / 未启用各有明确报错）。至少保留 1 台。
- **多路复审（只在相位模式显示与生效，默认关；关闭/运输会话里不可用）**：开启后，本轮只要派发过 `warp_probe`，轮次关闭前会被 `agent/turn-stopping` 拦住必须调用 `warp_probe_review` 闭环（轮次/票数/停滞由插件代码判定，不依赖任何外部 skill）。lane = 已启用探机，**用不同 CLI/模型 的探机做 lane，互补覆盖更全面**；设置页的开关只决定**新会话**默认，已开会话在右栏「折跃棱镜」页单独开关。`连续清洁轮数`（3）、`定罪票数`（2）、`最少有效路数`（4）、`最大轮次`（5）、`无进展轮数`（3）可调。运输模式下该工具不可用（调用即报错），也不会触发门禁。
- **一 CLI 一条目**：同一 CLI 只能添加一次（重复添加会被拒，扫描候选里也不再出现已添加的 CLI）；不同 CLI 可并存，探机之间不限并发。要改名称/参数请在原卡片上改。
- **记忆**：全在探机侧；DSH 只存 `sessions.json` 的 id 映射（原子写盘，重启还在）。
- **热加载**：加/删/启用探机即时生效——`syncProviders` 撤销旧 provider、补注册新的，`warp_probe` 的描述与 `probe` 参数说明同轮刷新。`sessions.json` 里已有会话保持原绑定。
- **三个入口**：设置模态框侧栏「折跃棱镜」（`settings.section`）+ 右栏「折跃棱镜」标签页（`sidebarRightTabs`，会话内点一下即落盘）+ 会话头部「折跃棱镜」按钮（打开右栏页）。表单读 `GET /api/warp-prism/state`、写 `PUT /api/warp-prism/config`。

## 安装

1. 需要 DSH `^0.3.0-rc.2 || ^0.4.0-rc.1`（覆盖 0.3.0-rc.2–0.3.x 与 0.4.0-rc.1–0.4.x，含 0.4.1-alpha.1；0.4.0-alpha.* 与 0.5.x 不在声明范围，不满足时宿主会以 `incompatible-version` 拒绝加载）。在桌面端 profile `package.json` 加依赖并启用 bundle：
   ```json
   "dependencies": { "dsh-warp-prism": "link:/path/to/dsh-warp-prism" }
   ```
   `dsh.profile.bundles` 追加 `"dsh-warp-prism"`。
   从 npm 安装则直接 `dsh plugin add dsh-warp-prism`（或等价方式）。
2. `link:` 安装要在该目录先 `npm install`（运行时依赖：pi SDK / MCP SDK / typebox / undici）。然后重启桌面端。状态目录 `~/.dsh/warp-prism/` 自动建出（`config.yml`/`agents.d/`）；之后改配置/加删探机都**即时生效**，不用再重启。
3. 加探机：`pi` 已内置常驻不用加；设置页/右栏「折跃棱镜」→「添加」→ 选其它本机 CLI 即加（自动纳入 enabled 并热注册）。名称可留空（跟 CLI 默认名）或事后「重命名」。
4. 回滚：删上面两行，重启桌面端即回。状态只在 `~/.dsh/warp-prism/`；唯一写到别处的是派遣 `omp` 时在任务 cwd 注入 `.omp/mcp.json`（连同 `.omp/.gitignore` 把该文件挡在 git 外），删掉即净。
5. 备份/恢复：manifest 已声明 `dsh.dataDirs`（`.dsh/warp-prism`，exclude `debug.log`/`probe-sessions`），dsh-config-manager 备份时默认收录该目录（`pluginData` 分区）；恢复回填后若想改回缺省，先删 `config.yml`，插件再种子重建。

## 验证（实测步骤）

前置：桌面端已装本包并重启；任意 preset 的会话均可（不再需要专用 preset）。

1. **转交全链路**：发一句话任务，DSH 经 `warp_probe` 转交（省略 `probe` 即走默认探机 `pi`；`pi`/`omp` 均已实测）；追问一句引用上文的，命中同一探机会话（续轮）。检查 `~/.dsh/warp-prism/sessions.json` 有映射（`{probe, probeSession}`）；**重启桌面端再追问，仍续轮**（pi 与 omp 均实测过）。
2. **模式三态与独立模型**：会话右栏「折跃棱镜」页切换模式——运输时模型可见工具只剩 `warp_probe/ask_user_question` 共 2 个，选了运输模型的话会话头部芯片应变成它；切回相位后工具全量放开、保留上次模型/思考强度，多路复审组重新出现；切到关闭后连相位 persona 也撤掉（普通会话），账号默认模型不变。设置页改缺省模式后新会话按缺省落盘。
3. **多路复审**：右栏开「本会话多路复审」→ 发一句会派发探机的任务，模型必须调 `warp_probe_review` 才能结束本轮；运输开着时复审不生效。
4. **约束**：把 `kilo` 加进来但取消启用 → 让它「用 kilo 干活」，应收到明确拒绝（`未知探机` / `未启用`），不会静默换别的探机。
5. **一 CLI 一条目**：已添加 `OMP` 后再点「添加」，候选里不再出现 `OMP`；直接调 API 重复添加会 400。
6. **清理孤儿**：删掉一个 DSH 会话后点「清理孤儿会话」，0 条也报「清理成功：没有孤儿会话」，有则报「清理成功，已清理 N 个孤儿会话」。
7. **mock**：`npm test`（`node --test test/*.test.js`，178 用例）覆盖 Config schema、行/文件合并、YAML 行号报错、答案提取、config 往返、唯一 id 分配、探机工作目录、续轮文件兜底、递话队列、改名路由。

## 探机适配状态（目录即代码：`lib/scan.js` CLI_CATALOG 为准；已实测 `pi` / `omp`，其余 41 种都当未实测，下表只列已测的）

| 探机 | spawn | resume | 会话 id 来源 | 状态 |
|---|---|---|---|---|
| pi | 不 spawn：SDK `createAgentSession()`（in-process） | `SessionManager.findById` 续轮（SDK） | `session.sessionManager.getSessionId()` | ✅ 已测（`experimental: false`） |
| omp | `omp -p --mode json`（stdin 任务） | `omp -p --mode json --resume {session}` | JSONL 首行 `{"type":"session",…,"id"}` | ✅ 已测（`experimental: false`） |

其余 41 种（17 种 `experimental: true` + 24 种 `headless: false` 占位）一律未实测：参数以 `lib/scan.js` 目录为准，用前先点设置页「测试」验证；`headless: false` 的加得进、跑起来直接拒单（标「待适配」）。适配指引见 [#9](https://github.com/kamasylvia/dsh-warp-prism/issues/9)：三步认领→验证（测试 ok + 真实续轮）→摘标，贴 `spawn/resume` + `messageVia` + `sessionIdPattern`/`answerSelector` 实测结论再提 PR。

## 布局

- `lib/index.js` — host：Config（手写 descriptor，不依赖 schemastery）+ provider 注册（provider 名 = 探机 id）+ `warp_probe` 工具 + HTTP API + 行/文件同源。
  `lib/schema.js` — Config 描述与校验（与真 schemastery 结构对拍，模块加载必不挂）。
- `lib/prompt.js` — persona + 会话级运输（锁工具、独立模型/思考强度的切换与保留）。
- `lib/transport.js` — 运输纯逻辑：记录规整、模型选择解析、模型目录（与官方选择器同源于 `ctx.llm`）。
- `lib/workers.js` — YAML 加载/校验（错误必带文件:行）+ 二进制探测。
- `lib/runner.js` — CLI 探机 spawn/resume/答案提取（不限并发）+ omp 的 `.omp/mcp.json` 注入。
- `lib/pi-sdk.js` — pi 探机 SDK 直调（in-process，不 spawn；续轮 + 会话文件兜底 + 错误面）。
- `lib/pi-tools.js` — pi SDK customTools：`warp_state` / `warp_steer` / `warp_local`。
- `lib/mcp-server.js` — omp 等 CLI 探机的 MCP 服务（stdio，三工具与 pi customTools 同源）。
- `lib/store.js` — `config.yml`/`sessions.json`/`transport-sessions.json` 读写（旧键读到即忽略）+ 探机递话队列。
- `lib/http.js` + `lib/client.js` — 设置页 API + 设置侧栏/右栏「折跃棱镜」表单。
- `lib/gc.js` — 孤儿会话清理。
- `lib/debug.js` — 诊断日志（事件/探机/退出码，不记任务正文）。
- `lib/scan.js` — 本机 CLI 扫描目录（共 43 种：`pi`/`omp` 已实测，17 种 experimental 待验证，24 种 `headless:false` 占位）+ 连通性测试。
