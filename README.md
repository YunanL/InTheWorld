# InTheWorld

Minecraft 多智能体社区实验，开发于 2026 年 10 月 30–31 日。多个居民在 Minecraft Java 1.21.6 的真实世界中探索、生存、对话、交换与协作；每位居民拥有独立记忆、模型设置和调用额度。浏览器观察室可以查看居民状态、感知、意图、行动、关系、社会事件及模型请求。

当前采用参考 Project Sid 思想的独立实现：居民围绕共同生存和社区发展，自行选择活动与协作方式。不是 Altera 原版 Project Sid 的安装包，也不预设实验一定产生职业、政府或稳定社会。

## 已有功能

- 多居民独立异步运行；同一居民的认知、对话、反思模块共享个人调用额度。
- 每人可配置独立的 Chat Completions 兼容端点、模型和 API Key。
- 独立的持久化经历、知识、意图、社会判断、地点与路线。
- 基于游戏状态的局部与远处采样感知，以及移动、采集、制作、拾取和物品交付。
- 邻近对话、传授、交换、承诺及自愿共同活动。
- 对行动前后的真实状态进行记录；取消、断线与有限自动重连。
- 本机观察室：人数与 API 配置、上线、暂停、离线、记录与状态查看。

## 环境

- Node.js 22（见 `.nvmrc`）。
- Minecraft Java 1.21.6 服务端和兼容客户端。
- 使用仓库中的 Paper 服务端辅助脚本时，需要 Java 21、Python 3 和 macOS/zsh。
- 用于居民推理的模型 API；运行模型会产生所选提供方的费用。`maxCallsPerResident` 是每次应用启动的个人请求次数上限，不是金额上限。

## 安装

```sh
git clone https://github.com/YunanL/InTheWorld.git
cd InTheWorld
nvm use
npm ci
cp config.example.json config.json
```

保留 `patches/` 和安装时的 `postinstall`：项目依赖这些针对 Minecraft 协议与库兼容性的补丁。不要复用其他项目的 `node_modules`。

`config.example.json` 保留了原实验的五位居民、社区模式、感知范围与决策间隔。按实际情况修改主机、端口、模型和 API 地址。自己的 `config.json` 不会被 Git 跟踪。

## Minecraft 服务端

已有兼容服务端时，可直接在 `config.json` 中填写地址；无需重复创建世界。新建本机服务器可使用 `minecraft-server/`，步骤见其 [说明](minecraft-server/README.md)。

实验使用无需正版账号登录的机器人，原本机服务器采用离线认证。配套示例绑定 `127.0.0.1`，仅用于本机；不将这种配置直接暴露到公网。

## 启动与 API 配置

先启动 Minecraft 服务器，再运行：

```sh
npm start
```

浏览器打开 <http://127.0.0.1:4317>。在“人数与 API”中配置模型、完整 API 请求地址和各居民密钥，再点击“让居民进入世界”。启动观察室本身不会自动让居民上线。

也可以通过环境变量提供公共 DeepSeek Key，再在设置中选择使用公共密钥：

```sh
read -s DEEPSEEK_API_KEY
export DEEPSEEK_API_KEY
npm start
```

macOS 且安装了 nvm 时，可双击 `start-intheworld.command`。观察者使用 Minecraft 1.21.6 连接 `127.0.0.1:25565`。

修改人数或 API 之前，先点击“居民离线”，等待请求与动作结束。“暂停决策”不会暂停 Minecraft 世界时间。停止后，`data/` 中的记录会留在本机，下次启动恢复；当前版本禁用观察室中的记忆归零接口。

观察者广播默认关闭。需要时在 `config.json` 设置 `observerBroadcast.enabled` 和允许广播的玩家名。

## 目录

```text
src/                    居民、模型调用、感知、动作、记忆、社会机制与 HTTP 服务
public/                 本机观察室页面
tests/                  68 项机制与模拟测试
patches/                固定依赖版本的兼容补丁
config.example.json     无密钥、无个人路径的配置模板
minecraft-server/       Paper 下载、启动与环境辅助工具
docs/DEVELOPMENT-NOTES.md 原始开发说明和历史升级记录
AUDIT.md                早期审计记录
research/               后续研究笔记
```

完整设计、原始测试记录和开发过程见 [开发说明](docs/DEVELOPMENT-NOTES.md)。其中较早的启动路径、软链接依赖和记忆重置说明属于历史记录；新安装以本 README 和当前代码为准。

## 验证

```sh
npm test
```

测试使用临时目录和模拟 API，不调用付费模型，不接入原有 Minecraft 世界或清空原数据库。真实游戏长期运行、具体模型行为及服务器承载能力仍需实际观察。配置允许更大居民数量，不代表已验证千人规模。

## 本次整理范围

本仓库保存原项目源码、前端、测试、兼容补丁、研究记录与必要服务端辅助工具，并补齐独立安装所需的配置模板及依赖锁文件。原始业务代码保持原样。

真实 API Key、居民记忆与模型记录、日志、备份、Minecraft 世界、客户端文件、第三方 JAR 和依赖目录保留在原电脑，不随源码上传。新安装将从空白居民记录开始。

参考：[Project Sid 论文](https://arxiv.org/abs/2411.00114)。
