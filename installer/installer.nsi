Unicode true
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!define APP "RestaurantOS"
!define VER "1.0.0"
Name "سامانه مدیریتی رستوران — WEBVA"
Caption "سامانه مدیریتی رستوران ${VER} — پیشگامان فناوری وارنا (WEBVA)"
BrandingText "پیشگامان فناوری وارنا (WEBVA) — webva.ir"
VIProductVersion "${VER}.0"
VIAddVersionKey /LANG=1033 "ProductName" "Restaurant Management System"
VIAddVersionKey /LANG=1033 "CompanyName" "WEBVA - Pishgaman Fanavari Varna"
VIAddVersionKey /LANG=1033 "LegalCopyright" "© WEBVA — webva.ir"
VIAddVersionKey /LANG=1033 "FileDescription" "RestaurantOS Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${VER}"
OutFile "..\dist\RestaurantOS-Setup-${VER}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
RequestExecutionLevel user
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\RestaurantOS.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "..\dist\win-unpacked\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ; one UAC prompt: lets phones (waiter app, QR menu, barcode scanner) reach the app over Wi-Fi
  ExecShell "runas" "$SYSDIR\cmd.exe" '/c netsh advfirewall firewall delete rule name=RestaurantOS & netsh advfirewall firewall add rule name=RestaurantOS dir=in action=allow protocol=TCP localport=8800,8801 profile=any' SW_HIDE
  CreateShortcut "$DESKTOP\سامانه مدیریتی رستوران.lnk" "$INSTDIR\RestaurantOS.exe"
  CreateDirectory "$SMPROGRAMS\${APP}"
  CreateShortcut "$SMPROGRAMS\${APP}\سامانه مدیریتی رستوران.lnk" "$INSTDIR\RestaurantOS.exe"
  CreateShortcut "$SMPROGRAMS\${APP}\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}" "DisplayName" "سامانه مدیریتی رستوران"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}" "Publisher" "پیشگامان فناوری وارنا (WEBVA)"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}" "URLInfoAbout" "https://webva.ir"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}" "HelpLink" "https://webva.ir"
SectionEnd

; Uninstall removes program files only. Sales data lives in %APPDATA% and is deliberately kept.
Section "Uninstall"
  ExecShell "runas" "$SYSDIR\cmd.exe" '/c netsh advfirewall firewall delete rule name=RestaurantOS' SW_HIDE
  RMDir /r "$INSTDIR"
  Delete "$DESKTOP\سامانه مدیریتی رستوران.lnk"
  RMDir /r "$SMPROGRAMS\${APP}"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}"
SectionEnd
