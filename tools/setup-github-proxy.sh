#!/usr/bin/env bash
# 在服务器（或任何直连 GitHub 较慢的 Linux 机器）上为当前仓库配置国内 GitHub 代理：
# - 自动探测可用镜像（默认依次测试 gh-proxy.org / ghfast.top / gh-proxy.com / ghproxy.net）
# - 把 origin 的拉取地址设为镜像地址，pull/push 地址保持 GitHub 直连，避免影响推送
# - 之后直接 git pull / git fetch / 面板更新 / 更新器脚本都会走镜像
#
# 用法：
#   bash tools/setup-github-proxy.sh            # 自动探测并配置
#   bash tools/setup-github-proxy.sh /path/repo # 指定仓库目录
# 可用环境变量覆盖镜像列表：
#   QQ_FARM_GITHUB_PROXIES=https://gh-proxy.org/,https://ghfast.top/ bash tools/setup-github-proxy.sh
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO=${1:-$(cd -- "$SCRIPT_DIR/.." && pwd -P)}
cd "$REPO"

command -v git >/dev/null 2>&1 || {
    echo "需要先安装 git" >&2
    exit 1
}
[ -d .git ] || {
    echo "$REPO 不是 Git 仓库（找不到 .git）" >&2
    exit 1
}

GITHUB_PROXIES=${QQ_FARM_GITHUB_PROXIES:-${QQ_FARM_GITHUB_PROXY:-https://gh-proxy.org/,https://ghfast.top/,https://gh-proxy.com/,https://ghproxy.net/}}
GITHUB_PROXY_TIMEOUT=${QQ_FARM_GITHUB_PROXY_TIMEOUT:-15}

if [[ "$GITHUB_PROXIES" =~ ^(off|0|false|no|none|direct)$ ]]; then
    echo "已通过环境变量关闭 GitHub 代理，不做修改。"
    exit 0
fi

REMOTE_URL=$(git remote get-url origin 2>/dev/null || true)
if [ -z "$REMOTE_URL" ]; then
    echo "找不到 origin 远程仓库，请先在仓库目录执行 git remote add origin ..." >&2
    exit 1
fi

DIRECT_URL=""
if [[ "$REMOTE_URL" == https://github.com/* ]]; then
    DIRECT_URL="$REMOTE_URL"
elif [[ "$REMOTE_URL" =~ ^https?://[^/]+/(https://github\.com/.+)$ ]]; then
    DIRECT_URL="${BASH_REMATCH[1]}"
fi

if [ -z "$DIRECT_URL" ]; then
    echo "origin 不是 GitHub HTTPS 地址（当前：$REMOTE_URL），跳过自动代理配置。" >&2
    echo "如使用 SSH 地址，可执行：git remote set-url origin https://github.com/<owner>/<repo>.git 后再运行本脚本。" >&2
    exit 1
fi

echo "仓库：$REPO"
echo "GitHub 地址：$DIRECT_URL"
echo "开始探测国内镜像（单个超时 ${GITHUB_PROXY_TIMEOUT}s）…"

SELECTED=""
run_probe() {
    if command -v timeout >/dev/null 2>&1; then
        GIT_TERMINAL_PROMPT=0 timeout "$GITHUB_PROXY_TIMEOUT" "$@"
    else
        GIT_TERMINAL_PROMPT=0 "$@"
    fi
}

LOCAL_IFS=$IFS
IFS=','
for PREFIX in $GITHUB_PROXIES; do
    PREFIX="${PREFIX// /}"
    PREFIX="${PREFIX%/}/"
    [ -n "$PREFIX" ] || continue
    URL="${PREFIX}${DIRECT_URL}"
    if run_probe git -c http.lowSpeedLimit=1000 -c "http.lowSpeedTime=${GITHUB_PROXY_TIMEOUT}" \
        ls-remote "$URL" HEAD >/dev/null 2>&1; then
        echo "可用：$PREFIX"
        SELECTED="$PREFIX"
        break
    fi
    echo "不可用或超时：$PREFIX"
done
IFS=$LOCAL_IFS

if [ -z "$SELECTED" ]; then
    echo "所有国内镜像都探测失败，保持原有 origin 配置不变。" >&2
    echo "可稍后重试，或通过 QQ_FARM_GITHUB_PROXIES 指定其它前缀。" >&2
    exit 1
fi

# fetch/pull 走镜像，push 仍走 GitHub 直连。
git remote set-url origin "${SELECTED}${DIRECT_URL}"
EXISTING_PUSH=$(git config --get remote.origin.pushurl 2>/dev/null || true)
if [ -z "$EXISTING_PUSH" ] || [[ "$EXISTING_PUSH" == https://github.com/* ]] || [[ "$EXISTING_PUSH" == https://*"/https://github.com/"* ]]; then
    git remote set-url --push origin "$DIRECT_URL"
fi

if run_probe git -c http.lowSpeedLimit=1000 -c "http.lowSpeedTime=${GITHUB_PROXY_TIMEOUT}" \
    ls-remote origin HEAD >/dev/null 2>&1; then
    echo
    echo "已配置："
    echo "  拉取（fetch/pull）：$(git remote get-url origin)"
    echo "  推送（push）：$(git remote get-url --push origin)"
    echo "之后 git pull / 面板更新 / 更新器脚本会自动走国内镜像；镜像失效时代码会自动切换其它镜像或直连。"
else
    echo "配置已写入，但通过镜像访问 origin 仍失败，请检查网络或更换 QQ_FARM_GITHUB_PROXIES。" >&2
    exit 1
fi