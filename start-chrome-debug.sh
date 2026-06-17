#!/bin/bash
# Chrome Inspect - 以远程调试模式启动 Chrome
# 双击此文件即可启动

# 先关闭已有 Chrome 实例
osascript -e 'quit app "Google Chrome"' 2>/dev/null
sleep 1

# 以调试模式启动
open -a "Google Chrome" --args --remote-debugging-port=9222

echo "Chrome 已以调试模式启动 (端口 9222)"
echo "按任意键退出..."
read -n 1
