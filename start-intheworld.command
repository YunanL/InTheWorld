#!/bin/zsh
set -e
set -o pipefail
umask 077
cd "${0:A:h}" || exit 1
finish() {
  print 'InTheWorld 已退出，个人经历和知识保留在 data 文件夹。'
  read -k 1 '?Press any key to close...'
  print
}
trap finish EXIT
export NVM_DIR="$HOME/.nvm"
source "$NVM_DIR/nvm.sh" --no-use
nvm use 22
mkdir -p logs
print '请保持 Minecraft 服务器运行，并先停止旧的 Mindcraft / 五居民实验。'
print '打开 http://127.0.0.1:4317 ，可先在“人数与 API”中设置居民数量及各自API。'
print '点击“让居民进入世界”才开始并行调用模型。'
node src/server.js 2>&1 | tee "logs/session-$(date +%Y%m%d-%H%M%S).log"
