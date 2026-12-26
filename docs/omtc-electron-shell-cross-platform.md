# OMTC 独立窗口

控制台和全局看板分别使用无父窗口的 BrowserWindow，共享一个 Electron 主进程和 GPU 进程。页面仍由插件 worker 的回环 HTTP、RPC 和 SSE 提供。标题栏通过同源脚本加载。关闭会隐藏页面，看板记录 closed，收起或最小化记录 tucked。恢复时沿用原页面。跨端口重新加载时只在第一份快照恢复 boardViewport，用户此后的拖动和缩放优先。

插件激活时只恢复窗口偏好、收起状态和快捷键。没有待接管的窗口时，后台常驻的 Electron 壳进程数为 0。首次从状态栏胶囊或命令打开看板或控制台时才启动壳，默认全局快捷键 `Alt+B` 随首次连接注册，壳运行期间有效，退出时释放。壳未运行时修改快捷键只保存设置。若系统已占用快捷键，仍可从状态栏打开窗口。

暖盘启动通常约 1–4 秒。首次启动受磁盘、杀毒软件首次扫描和系统负载影响，实验室高负载下曾测到 Electron 原生初始化在 `whenReady` 前耗时 16–40 秒。等待期间会话 RPC 可以照常使用，停用插件会取消尚未就绪的子进程。

## 启动入口

Electron 45.6.1 的 [LoadAppPackage](https://github.com/electron/electron/blob/v45.6.1/shell/browser/app_package.cc) 在允许目录入口时按 app.asar、app、default_app.asar 顺序查找应用。[GetResourcesPath](https://github.com/electron/electron/blob/v45.6.1/shell/common/node_bindings.cc#L532) 在 Windows 和 Linux 使用运行文件同级的 resources，macOS 由 [MainApplicationBundlePath](https://github.com/electron/electron/blob/v45.6.1/shell/common/mac/main_application_bundle.mm) 定位 Contents/Resources。[init.ts](https://github.com/electron/electron/blob/v45.6.1/lib/browser/init.ts) 加载已选中的包。位置参数由 [default_app](https://github.com/electron/electron/blob/v45.6.1/default_app/main.ts) 解析，无法覆盖 Orca 正式包已选中的 app.asar。

镜像保留可执行文件名，在自己的资源目录写入 app/package.json 和 app/main.cjs。镜像启动只传 Chromium 开关。Windows 仅支持打包的 Orca.exe 镜像。macOS 和 Linux 还可使用本机已有的通用 Electron，确认存在 default_app.asar 且没有其他应用入口时传入应用目录。若上游启用 OnlyLoadAppFromAsar，此目录入口将失效。

## 平台差异

以 [Orca v1.4.323 发布配置](https://github.com/stablyai/orca/blob/v1.4.323/config/electron-builder.config.cjs) 为准，三端都有 x64 与 arm64 发行版，直接沿用本机安装架构。优先读取 ORCA_APP_EXECUTABLE，其次 OMTC_ORCA_EXECUTABLE。环境变量应指向 GUI 程序的绝对路径。

| 平台 | 本机来源 | 运行时布局和限制 |
| --- | --- | --- |
| Windows | NSIS，优先 %LOCALAPPDATA%/Programs/orca/Orca.exe，再查 Program Files、CLI 相邻目录与当前 Orca 运行文件 | 缓存位于 %LOCALAPPDATA%/Orca/omtc-electron-shell。Orca.exe、DLL、pak、ICU、快照及 locales 优先硬链接。应用模型 ID 为 omtc.ElectronShell，任务栏可能沿用 Orca 图标。 |
| macOS | dmg 或 zip，查 /Applications、用户 Applications、当前运行文件及 Spotlight | 缓存位于 ~/Library/Caches/Orca。OMTC.app 保留 Info.plist、PkgInfo 和 MacOS/Orca 的字节，核对 CFBundleExecutable。Frameworks 和资源目录链接到原包，Resources/app 独立生成。直接启动镜像，原包须保留。镜像不继承原包的完整资源签名和公证，企业策略或系统验证可能拒绝启动。 |
| Linux | AppImage、deb、rpm。查 APPDIR、XDG 缓存 orca/appimage 下完整的 squashfs-root、/opt/{Orca,orca-ide,orca}、祖先进程和 PATH 上已有的 Electron | 优先 orca-ide，兼容旧文件名和 resources/bin/orca-ide。对临时 FUSE 挂载优先用已解包缓存。镜像只接受有执行位的 ELF 二进制，要求同目录有 icudtl.dat、v8_context_snapshot.bin、resources.pak 和完整应用入口。主文件用硬链接或副本，软链接会让真实路径回到原包。Wayland 可忽略窗口位置请求。 |

macOS 镜像和通用 Electron 均用 plutil 读取 Info.plist 的 CFBundleExecutable、CFBundleName。启动前检查 Contents/Frameworks 下的 Electron Helper.app 或与 CFBundleName 同名的 Helper.app，要求包内 Contents/MacOS 下的对应文件可执行。两者都不符合时直接报错，避免 Electron 在查找辅助进程时崩溃。

Linux 的 trusted-worker 环境白名单会过滤图形会话变量。worker 从父进程开始沿 /proc 的 PPid 最多上溯 12 层，只从第一个带 DISPLAY 或 WAYLAND_DISPLAY 的祖先补全这两项、XAUTHORITY、XDG_SESSION_TYPE、XDG_CURRENT_DESKTOP 和 XDG_CACHE_HOME，已有值优先。缓存未指定时回退到 ~/.cache。若仍无显示，再探测 XDG_RUNTIME_DIR 或 /run/user/<uid> 下的 wayland-0，找不到时明确报错。启动子进程前移除 AppImage、Node 启动变量和 LD_PRELOAD，从 LD_LIBRARY_PATH 与 XDG_DATA_DIRS 中去掉空项、临时挂载目录和原 APPDIR 及其子目录。

缓存按插件数据路径隔离，源运行库的标识、大小、修改时间和壳脚本决定缓存代次。跨卷或权限不允许链接时会在本地复制，可能占用数百 MB。先在临时目录组装，再原子发布。新进程接管后清理旧代次。插件仓库不包含运行库，窗口链路不下载任何程序，不修改已安装的 Orca 应用。

Linux 运行前检查 setuid 辅助程序和用户命名空间。可用用户命名空间但没有合格辅助程序时只关闭 setuid 路径。root 或两者都不可用时会传 --no-sandbox，这会降低 Chromium 进程隔离，不能把渲染器的 sandbox 配置视作等价保护。/dev/shm 小于 512 MiB 或不可读取时使用磁盘后备，可用 OMTC_DISABLE_DEV_SHM_USAGE=1 或 0 覆盖。沿用 X11、Wayland 和 WSLg 的环境选择。

## 生命周期与隔离

每个配置使用独立 userData 和单实例锁。仅监听 127.0.0.1 随机端口，用 Node net 长连接在三端共用一套指令分发和事件推送。专用就绪文件存 PID、版本、端口和随机 256 位令牌，POSIX 权限为 0600，Windows 继承用户本地缓存 ACL。此令牌独立于页面登录令牌，不进入 URL 或进程参数。页面禁用 Node，隔离上下文，拒绝新窗口、权限申请及外部导航。

worker 每 5 秒续约，正常停用主动关闭。断线超过约 25 秒自动退出，接管会使旧连接失效。若服务地址未变则保持原页面，地址变化则重载。窗口事件约每 90 毫秒合并回报。图标分组、窗口阴影、快捷键冲突、缩放和定位受桌面系统影响。Windows 的 detached 启动仍可能受外层 Job 约束。一次真机测试只能代表当前父进程环境。

保留 disable-backgrounding-occluded-windows，避免窗口被遮挡后看板画布黑屏或动画停摆。硬件加速和 Chromium 默认后台节流保持开启，隐藏和最小化窗口仍可节流。在启用 freezeWhenHidden 且控制台已创建、两窗均不可见时，worker 冻结 SSE。

Windows 验收核对双窗口截图、同一壳 PID 下的两个渲染进程、缩放和平移、重连接管和退出。macOS 与 Linux 尚未在实体桌面实测，目前依据源码核验、注入单测和启动预检，仍需核对苹果签名与 Helper 启动、Linux 沙箱、全局快捷键及 Wayland 停靠。
