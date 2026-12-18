; scripts/nsis/installer.nsh
; 卸载器自定义页：询问是否同时清理已下载的运行时环境（Windows 版 runtime 在
; %LOCALAPPDATA%\blank_tool\runtime\，不随安装包分发，首次启动时下载）。
;
; 用 customUnWelcomePage 而不是 customUninstallPage：后者插在 MUI_UNPAGE_INSTFILES
; 之后，那时卸载段已经跑完；替换欢迎页才能让勾选发生在 un.install 执行之前，
; customUnInstall 里按结果删目录、且进度条正常。
;
; 注意：electron-builder 把本文件 include 在 MUI2.nsh 之前（自定义 include 属于
; 生成的 sharedHeader），所以函数体放在宏里、由模板在 MUI2 之后展开，避免
; MUI_HEADER_TEXT 未定义。

; 只有卸载器那一遍编译（BUILD_UNINSTALLER）需要这些变量/宏：本文件属于
; electron-builder 的 sharedHeader，安装器那一遍也会读它，未加守卫会报
; warning 6001（变量未使用）并被当作错误。
!ifdef BUILD_UNINSTALLER
!include "nsDialogs.nsh"
!include "LogicLib.nsh"

Var UnDeleteRuntime
Var UnRuntimeCheckbox

!macro customUnWelcomePage
  UninstPage custom un.runtimeCleanupPage un.runtimeCleanupPageLeave

  Function un.runtimeCleanupPage
    !insertmacro MUI_HEADER_TEXT "卸载 ${PRODUCT_NAME}" "请选择是否同时清理已下载的运行时环境。"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateCheckbox} 0 0 100% 12u "同时删除已下载的运行时环境（Python / JDK / adb 等；下次安装时自动重新下载）"
    Pop $UnRuntimeCheckbox
    ; 默认勾选
    ${NSD_Check} $UnRuntimeCheckbox

    nsDialogs::Show
  FunctionEnd

  Function un.runtimeCleanupPageLeave
    ${NSD_GetState} $UnRuntimeCheckbox $0
    StrCpy $UnDeleteRuntime $0
  FunctionEnd
!macroend

!macro customUnInstall
  ; 静默卸载（/S，含自动更新时旧版卸载器）不显示自定义页，$UnDeleteRuntime 为空，
  ; 不会误删；${isUpdated} 再兜一层保险。
  ${IfNot} ${isUpdated}
  ${AndIf} $UnDeleteRuntime == 1
    RMDir /r "$LOCALAPPDATA\blank_tool\runtime"
  ${EndIf}
!macroend
!endif
