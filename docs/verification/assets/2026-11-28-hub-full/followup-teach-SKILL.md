---
name: teach
description: Teach the user a new skill or concept, within this workspace.
---

## 第一次短课：直接制作

默认只讲一个核心概念、一个可运行例子和 1–2 道测验题，先让学习者获得一次可核验的小成果。

用户已说明学习目标、已有基础和应用场景时，不重复采访或扫描无关业务源码。只检查已有 MISSION/lessons/assets：第一次建课优先用包内 scripts/create_lesson.py，一次交付首课、速查页、共享 CSS/测验组件、MISSION、RESOURCES 和学习起点记录；不先全文读取全部格式文件。已有课程时保留原文件，按[进阶工作流](references/advanced-workflow.md)复用资产。

把教学内容写入本任务临时 JSON。字段：topic、title、mission（具体应用目标）、success（可观察行为列表）、prior_knowledge（仅用户自述）、explanations（heading/text 列表）、reference_items（term/definition 列表）、questions（question/choices/answer/explanation 列表，answer 是从 0 开始的正确选项索引）。选项长度尽量一致；生成器自动轮换正确位置，不用排版暗示答案。

写题时逐题用已读取材料或实际运行结果核对：题干明确在问变量本身、调用返回值还是内部状态，避免混称；正确选项与解释须对应同一对象，且不能因近义选项产生多个正确答案。

可选 example 为 language（javascript/python）、code、expected_output（字符串列表）；代码会作为真正学习材料保存在 examples/，生成器不会执行。编程课生成后必须通过真实命令运行该文件，核对输出，失败先修正；不能仅凭 exampleExecuted=false 的生成回执说示例已验证。JavaScript 闭包计数器课可加 practice="counter"，提供实际可交互的闭包计数组件；其他自定义交互按[进阶工作流](references/advanced-workflow.md)制作。

sources 为 title/note/verified 列表，每项用 url（HTTPS 网页）或 path（当前学习工作区内确实存在的材料）之一指向来源，不捏造 URL；工作区外材料或其他语言示例使用[进阶工作流](references/advanced-workflow.md)。只把实际读取的一手资料或用户提供的材料标为 verified=true；需要联网时通过宿主网络审批读取最相关的一份资料，失败或只有链接就标 false 并保留来源缺口。不把无关项目文件当学科知识来源。不把未完成练习写成“已学会”。constraints/out_of_scope 可记录已知范围，不虚构用户偏好。

```bash
"$EVOWORK_OFFICE_PYTHON" "<本 SKILL.md 所在目录>/scripts/create_lesson.py" /abs/task-temp/lesson.json --output /abs/project
```

output 是当前学习工作区。生成器拒绝覆盖已有课程文件，回执给出实际写入路径与待运行的示例文件。

## 运行示例并交付入口

在 output 目录直接运行一次生成的示例，与输入 expected_output 逐行核对。JavaScript 在 POSIX shell 使用：

```bash
FORCE_COLOR=0 node examples/0001-example.mjs
```

PowerShell 使用 `$env:FORCE_COLOR='0'; node ./examples/0001-example.mjs`。Python 示例用绑定的办公解释器运行回执路径。关闭颜色避免数字输出附带终端控制符。读取真实工具输出核对即可；失败才定点修正后重跑，成功后不再套用新的比较脚本或全面重扫课程目录。

默认主交付物是 `lessons/0001-first-concept.html`。生成与示例核对成功后，依次直接调用实际公布的 `mcp__workspace_files__register_file` 和 `mcp__workspace_files__open_file`，path 均为首课的真实绝对路径。速查、样式、测验脚本、示例、使命、来源和学习记录作为本地配套保留，通过首课链接或目录访问，不逐个建立主产物卡片。用户明确要求查看其他文件时再按需交付。

完成这两个原生请求后，简短报告实际运行结果，等待学习者反馈，结束本轮；不寻找批量或并行封装，不继续生成多课。

## 续课或复杂课程

已有课程、自定义交互、其他语言示例、目标不清或更新使命时，先读取[进阶工作流](references/advanced-workflow.md)，再按需读取其中相应格式文件。保留既有课程和资产，遵循材料核验、用户确认与真实学习记录要求。
