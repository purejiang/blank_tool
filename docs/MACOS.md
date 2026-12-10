# macOS 开发与自用打包

本文覆盖 **Apple Silicon（arm64）** 上的开发运行与自用安装包。对外分发（签名/公证）
见文末「阶段 3」。

> 结论先说：**自用不需要签名、不需要公证、不需要 Apple Developer 账号。**
> 本机构建出来的 `.app` 没有 `com.apple.quarantine` 属性，双击即可运行；
> 只有「从别的机器/网络传到这台 Mac」才需要去隔离（见 §4）。

## 1. 环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | ≥ 20 | `vite 6` / `electron-vite 5` 要求；带 npm |
| Python | ≥ 3.10 | 后端硬性要求（`app/common/task_manager.py` 用了 `dict \| None` 运行时注解） |
| Git | 任意 | 版本号与发版流程依赖 tag |

macOS 自带的 `/usr/bin/python3` 是 3.9，**不能**跑后端（会在启动时被版本守卫拦下并打印明确错误）。

```bash
# Homebrew 在 Apple Silicon 默认路径，若 brew 不在 PATH：
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:$PATH"

brew install node python@3.12
npm install
```

不想装 Python 时，也可以在应用里把「设置 → 本地运行时 → Python」指向任意 3.10+
解释器（例如 python-build-standalone 的 `python/bin/python3`），改完重启应用生效。

## 2. 开发运行

```bash
npm run dev            # electron-vite dev：main/preload 构建 + renderer dev server + Electron
npm run check          # lint + typecheck + vitest
npm run check:full     # check + 后端 pytest + IPC 字符串契约
```

macOS 下的行为差异（由 `src/main/platform/` 适配层实现）：

- **关窗 = 隐藏**：应用继续留在 Dock；`Cmd+Q` 或托盘「退出」才真正退出。
- **保留应用菜单**（App / Edit / Window）：`Cmd+C/V/A/Z`、`Cmd+Q` 依赖这些 role，
  置空菜单会让它们静默失效。
- **自动更新关闭**：未签名构建无法完成 electron-updater 的下载安装，检查更新会提示
  「当前平台暂不支持应用内自动更新」。

### 后端契约测试的解释器

`npm run test:contracts` 现在通过 `scripts/test-contracts.mjs` 自动挑 `python3`/`python`，
并校验版本 ≥ 3.10、pytest 可用。缺 pytest 时：

```bash
python3.12 -m venv .venv && . .venv/bin/activate && pip install pytest
```

## 3. 运行时资产 `runtime/`（工具功能必需）

`runtime/` 不入库（见 `.gitignore`），每台机器/每个平台各自装配；应用启动时把它整个
作为工具与解释器的容器（`BT_RUNTIME_DIR`），打包时由 electron-builder 作为
`extraResources` 拷进安装包。

macOS 需要的目录结构（与代码里的默认路径一一对应，见
`backend/app/tools/tool_manager.py` 的 `_default_tool_path`）：

| 目标路径（相对 `runtime/`） | 来源 | 备注 |
|---|---|---|
| `adb/adb` | Android SDK `platform-tools`（macOS 版） | 从 Google 下载的包解压后 `adb` 直接拷入 |
| `aapt/aapt2` | Android SDK `build-tools/<ver>/aapt2` | 代码默认找 `aapt2`（不是废弃的 `aapt`） |
| `android/zipalign` | Android SDK `build-tools/<ver>/zipalign` | |
| `android/apksigner.jar` | Android SDK `build-tools/<ver>/lib/apksigner.jar` | **始终是 JAR**，靠 `runtime/jre` 的 java 执行 |
| `android/android.jar` | Android SDK `platforms/android-XX/android.jar` | aapt2 `link` 需要；版本与 Windows 分发保持一致 |
| `apktool/apktool.jar` | apktool 官方 jar（与 Windows 侧同版本，如 2.12.1） | 纯 Java，跨平台 |
| `bundletool/bundletool.jar` | bundletool 官方 jar（如 1.18.1） | 纯 Java，跨平台 |
| `jre/bin/java`、`jre/bin/jarsigner` | Temurin JDK（macOS aarch64） | 把 JDK 的 `Contents/Home/*` **展平**到 `runtime/jre/`，使 `runtime/jre/bin/java` 存在 |
| `python/bin/python3` | python-build-standalone（`aarch64-apple-darwin-install_only`） | 打包版后端解释器；`PATH_CONFIG_DEFAULTS.runtimeExecutable` 在非 Windows 上就是它 |
| `mitmproxy/lib`（可选） | 应用内「网络抓包」安装 | 抓包功能运行时通过界面安装，不装也能打包启动 |

白包插件（`plugins-dist/white-label-packer`）与集成测试额外会用到：

- `jre/bin/keytool`：读取签名证书信息（Temurin JDK 自带，随 `jre/` 一起展平即可）；
- `android/smali-2.5.2.jar`：仅 `tests/contracts/test_white_label_packer.py` 的合成 APK
  夹具需要，不属于应用运行时依赖。

装配后的体检（打包前 `npm run build:mac` 会自动跑）：

```bash
npm run check:runtime
```

常见坑：

```bash
# 1) 可执行位：从 zip/网盘拷来的二进制常常丢 +x
chmod +x runtime/adb/adb runtime/aapt/aapt2 runtime/android/zipalign \
         runtime/jre/bin/java runtime/jre/bin/jarsigner runtime/python/bin/python3

# 2) 架构：arm64 机器上必须是 arm64（或 universal），x86_64 需要 Rosetta
file runtime/adb/adb runtime/python/bin/python3 runtime/jre/bin/java

# 3) 从外部拷入的二进制带隔离属性 → 运行时被 Gatekeeper 拦
xattr -dr com.apple.quarantine runtime
```

> Android build-tools 的 macOS 二进制历史上是 x86_64。若 `file` 显示 x86_64，Apple Silicon
> 上需要 Rosetta：`softwareupdate --install-rosetta --agree-to-license`；否则请换 arm64 版本。
> JRE 与 Python 必须与主机同架构（arm64），三者混用会在启动时报 architecture mismatch。

### 没有 `runtime/` 时怎么用

应用本身照常启动，只是工具页会显示工具不可用。可以先用系统/自备工具顶替：
设置页 →「工具路径」逐个指定（adb / aapt2 / zipalign / apktool / bundletool / apksigner / java）。
例如 `brew install --cask android-platform-tools` 后把 adb 指向
`/opt/homebrew/bin/adb`，Java 指向 `/usr/local/opt/openjdk/bin/java` 等。

## 4. 自用安装包（不签名）

```bash
# 最快：不产 dmg，直接出可双击的 .app
npx electron-builder --mac --arm64 --dir
# 产物：build/mac-arm64/Blank Tool.app   → 拖进 /Applications

# 需要安装包
npm run build:mac
# 产物：build/Blank-Tool-<version>-arm64.dmg
```

- `scripts/build.mjs` 在 macOS 上默认设置 `CSC_IDENTITY_AUTO_DISCOVERY=false`（跳过签名）；
  要签名时传 `--signed` 或自行设置 `CSC_*` 环境变量。
- **本机构建 → 本机运行**：没有 quarantine，双击直接开。
- **跨机器搬运**（AirDrop / 下载 / U 盘 / 别的 Mac 构建）：去掉隔离即可

  ```bash
  xattr -dr com.apple.quarantine "/Applications/Blank Tool.app"
  # 或者 Finder 里右键 →「打开」，确认一次即可
  ```

- 未签名不影响功能：不弹「无法验证开发者」的场景包括本机构建；对外分发才会被 Gatekeeper
  拦（见 §5）。
- 可选（一般不必）：`codesign --force --sign - "/Applications/Blank Tool.app"` 做 ad-hoc 签名，
  让 bundle 签名自洽、减少 TCC（通知/本地网络）重复授权；这仍然不需要 Apple 账号。

## 5. 阶段 3：对外分发（需要 Apple Developer）

只有「别人下载你的 dmg 也要能双击打开」时才需要这一节，自用可跳过。

1. 加入 Apple Developer Program，申请 **Developer ID Application** 证书；
2. 构建环境提供 `CSC_LINK` / `CSC_KEY_PASSWORD`（或本机钥匙串已有证书），`--signed` 构建；
3. `hardenedRuntime` + `entitlements`（Electron 需要 JIT 相关 entitlement），并开启
   `notarize`（`appleId` / `appleIdPassword` / `teamId`）；
4. `runtime/` 里的第三方可执行文件不在 app bundle 的默认签名范围内，需要登记到
   `build.mac.binaries`（或 `afterPack` 钩子里用 `codesign` 逐个签名），否则公证会失败；
5. 要做 macOS 自动更新，`mac.target` 还要加 `zip`，让 electron-builder 产出
   `latest-mac.yml`，再把主进程的 `platform.supportsAutoUpdate` 打开。

在完成 1–4 之前，`release.mjs`（Windows 专用流程）在 macOS 上会直接失败并提示改用
`npm run build:mac` + `gh release upload`。

## 6. 已知限制

- 仅验证 Apple Silicon（arm64）；Intel 需要另一套 x64 runtime（adb/JRE/Python）与
  `--x64`/universal 构建。
- macOS 自动更新关闭（未签名构建无法安装更新）。
- `adb connect` 到局域网设备可能触发「本地网络」授权（已在 `Info.plist` 写入
  `NSLocalNetworkUsageDescription`）；USB 调试不受影响。
- 旧配置里残留的 `D:\...` 绝对路径在 macOS 上无效，需要在设置页重选；相对路径
  （含 Windows 反斜杠写法）会被自动归一化，无需手工处理。
