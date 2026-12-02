# 本机 Minecraft 服务端

这里包含原 `minecraft-ai-town` 中必要的辅助工具，不包含第三方服务端 JAR 或旧世界。

需要 Java 21、Python 3；`.command` 文件用于 macOS / zsh。

## 创建本机服务器

```sh
cd minecraft-server
cp server.properties.example server.properties
./download-paper.command
./start-server.command
```

首次运行会提示阅读 Minecraft EULA 并生成 `eula.txt`。阅读并自行接受后，再次运行 `start-server.command`。服务端启动完成会显示 `Done`。连接地址为 `127.0.0.1:25565`，Minecraft 版本为 1.21.6。

示例使用离线认证以支持机器人，且仅绑定本机回环地址。不要直接用于公网服务。要停止服务器，在它自己的控制台输入 `stop` 并等待正常保存完成。

## 可选：保留饥饿与动物、清除敌对怪物

先至少成功启动一次 Paper 1.21.6，使其下载并生成 `cache/mojang_1.21.6.jar` 和世界目录。然后在服务端控制台输入 `stop`，等待完成，再从本目录运行：

```sh
python3 -c 'from hunger_world import install; print(install("."))'
./start-server.command
```

`hunger_world.py` 会写入世界数据包和相关服务器属性。它会清除敌对怪物，属于显式设置的实验环境规则。仅在自己选择用于该实验的服务器上执行；不会运行旧项目中的世界重建或记忆清空脚本。

旧世界、插件、材质和客户端不包含在仓库中。原电脑里的世界继续保留，新安装默认生成新世界。
