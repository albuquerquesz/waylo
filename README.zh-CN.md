# Screen Recorder

Screen Recorder 是一个面向 Hyprland 的 Linux Wayland 屏幕录制与视频编辑器。

## 支持范围

- 仅支持 Linux + Hyprland + Wayland。
- 使用 Tauri、XDG Desktop Portal、PipeWire 和 GStreamer。
- X11、其他桌面环境、macOS 和 Windows 均不受支持。

## 开发

```bash
npm install
npm run desktop:dev
```

构建 Linux 包：

```bash
npm run build
```

录制流程需要可用的 `xdg-desktop-portal-hyprland`、PipeWire 和 GStreamer H.264 编码器。
