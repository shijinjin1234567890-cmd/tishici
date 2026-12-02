// 提示词急救站 · 托盘小管家
// 常驻右下角系统托盘：点窗口的 X 只是关窗口，程序和猫咪图标还在；点托盘图标随时重新打开；
// 只有右键托盘图标选「退出」才会真正关掉本地服务。
// 用 Windows 自带的 csc.exe 编译（见 build-tray.bat），不装任何东西。
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Threading;
using System.Windows.Forms;

namespace PromptFirstAidTray
{
    static class TrayApp
    {
        static string BaseDir;      // 程序所在目录（TrayApp.exe 放在软件根目录）
        static string NodeExe;      // node.exe 路径，优先 .\nodejs\node.exe
        static string IconPath;
        static int Port = 4010;     // 与 server.js 默认一致；改了端口就重新编译时改这里
        static Mutex SingleInstanceMutex;   // 整个程序生命周期持有，防止右下角叠一排猫

        [STAThread]
        static void Main()
        {
            // 单实例：已经有一个托盘在跑就直接退出
            bool created;
            SingleInstanceMutex = new Mutex(true, "PromptFirstAidTraySingleInstance", out created);
            if (!created) return;

            BaseDir = AppDomain.CurrentDomain.BaseDirectory;
            IconPath = Path.Combine(BaseDir, "icon.ico");
            NodeExe = File.Exists(Path.Combine(BaseDir, "nodejs", "node.exe"))
                ? Path.Combine(BaseDir, "nodejs", "node.exe")
                : "node";   // 没有便携运行时就用系统 PATH 里的 node

            // 启动：起本地服务并打开 app 窗口（open.js 内部会判断服务是否已在跑）
            LaunchApp();

            Application.EnableVisualStyles();

            var tray = new NotifyIcon();
            tray.Icon = LoadTrayIcon();
            tray.Text = "提示词急救站（点一下打开，右键更多操作）";
            tray.Visible = true;

            var menu = new ContextMenuStrip();
            var openItem = new ToolStripMenuItem("打开提示词急救站");
            var quitItem = new ToolStripMenuItem("退出（同时关闭本地服务）");
            menu.Items.Add(openItem);
            menu.Items.Add(quitItem);
            tray.ContextMenuStrip = menu;

            openItem.Click += (s, e) => LaunchApp();
            tray.MouseClick += (s, e) =>
            {
                // 左键点图标也打开（右键留给菜单）
                if (e.Button == MouseButtons.Left) LaunchApp();
            };
            quitItem.Click += (s, e) =>
            {
                QuitServer();
                tray.Visible = false;
                Application.Exit();
            };

            Application.Run();
        }

        // 托盘图标加载：.NET 的 Icon 类对 PNG 压缩的 .ico 支持不稳，优先走 icon.png
        // 经 Bitmap -> GetHicon 转换；再退回 .ico，最后退回系统默认图标，保证一定有图标显示。
        static Icon LoadTrayIcon()
        {
            try
            {
                string png = Path.Combine(BaseDir, "icon.png");
                if (File.Exists(png))
                {
                    using (var bmp = new Bitmap(png))
                    {
                        return Icon.FromHandle(bmp.GetHicon());
                    }
                }
            }
            catch { /* fall through */ }
            try
            {
                if (File.Exists(IconPath)) return new Icon(IconPath);
            }
            catch { /* fall through */ }
            return SystemIcons.Application;
        }

        static void LaunchApp()
        {
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = NodeExe,
                    Arguments = "\"" + Path.Combine(BaseDir, "open.js") + "\"",
                    WorkingDirectory = BaseDir,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                // 托盘模式下让 server 常驻（不自退），退出时由托盘调 /api/tray-quit 收尾
                psi.EnvironmentVariables["PO_IDLE_MS"] = "0";
                var p = Process.Start(psi);
                if (p != null) { p.Exited += (s, e) => { }; p.EnableRaisingEvents = true; }
            }
            catch (Exception ex)
            {
                MessageBox.Show("启动失败：\r\n" + ex.Message, "提示词急救站",
                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        static void QuitServer()
        {
            // 优雅关闭：通知 server 自己退出；连不上（可能已自退/没起）就跳过，不报错
            try
            {
                using (var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) })
                {
                    http.GetAsync("http://127.0.0.1:" + Port + "/api/tray-quit").Wait(TimeSpan.FromSeconds(2));
                }
            }
            catch { /* server 没在跑或端口对不上，忽略 */ }
        }
    }
}
