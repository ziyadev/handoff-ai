// The Windows desktop, for apps/desktop/e2e/update-real-windows.ts: what is
// on screen and in front, real input (SendInput), a fullscreen window, the
// tray icon, screenshots. Compiled at test time with the .NET Framework's
// own csc.exe (C# 5), so nothing is downloaded:
//   csc /out:windesk.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll windesk.cs
//
// windesk foreground                 hwnd, pid, process, title of the window in front
// windesk windows                    the visible top-level windows (not cloaked)
// windesk idle                       ms since the last input (GetLastInputInfo)
// windesk screen                     the primary screen's size
// windesk click X Y [right]          moves the mouse there and clicks (SendInput)
// windesk keys VK...                 presses keys (SendInput): Up, Return, ...
// windesk jiggle SECONDS EVERY_MS    moves the mouse a little every EVERY_MS
// windesk fullscreen TITLE           a borderless, maximized, topmost window in front
// windesk window TITLE X Y W H       a normal window in front
// windesk activate HWND              brings a window to the front
// windesk maximize HWND              maximizes a window
// windesk exists CLASS               whether a top-level window of CLASS exists
// windesk client HWND                the client area's screen origin and size
// windesk shot PATH                  a screenshot of the whole screen (PNG)
// windesk pixel X Y                  the color on the screen there: r,g,b
// windesk tray PID                   the rectangle of PID's tray icon
// windesk procs NAME                 pid, start time and path of NAME.exe processes
// windesk version PATH               the file's product version
// windesk threads PID PREFIX         priorities of PID's threads named PREFIX*
// windesk monitor PATH SECONDS       logs every change of the window in front and
//                                    every window that appears or goes, for SECONDS
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class WinDesk
{
    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT
    {
        public int dx, dy;
        public uint mouseData, dwFlags, time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT
    {
        public ushort wVk, wScan;
        public uint dwFlags, time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct INPUTUNION
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT { public uint type; public INPUTUNION u; }

    [StructLayout(LayoutKind.Sequential)]
    struct NOTIFYICONIDENTIFIER
    {
        public uint cbSize;
        public IntPtr hWnd;
        public uint uID;
        public Guid guidItem;
    }

    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref POINT point);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("kernel32.dll")] static extern uint GetTickCount();
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr hwnd, out uint key, out byte alpha, out uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
    [DllImport("shell32.dll")] static extern int Shell_NotifyIconGetRect(ref NOTIFYICONIDENTIFIER id, out RECT rect);
    [DllImport("kernel32.dll")] static extern IntPtr OpenThread(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern int GetThreadPriority(IntPtr thread);
    [DllImport("kernel32.dll")] static extern int GetThreadDescription(IntPtr thread, out IntPtr description);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);

    const uint INPUT_MOUSE = 0;
    const uint INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_MOVE = 0x0001;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const ushort VK_MENU = 0x12;
    const int DWMWA_CLOAKED = 14;
    const int GWL_EXSTYLE = -20;
    const int WS_EX_LAYERED = 0x80000;
    const int WS_EX_TRANSPARENT = 0x20;
    const int WS_EX_NOACTIVATE = 0x8000000;
    const uint LWA_ALPHA = 0x2;
    const int SW_RESTORE = 9;
    const int SW_MAXIMIZE = 3;
    const int SW_SHOWNORMAL = 1;
    const uint THREAD_QUERY_LIMITED_INFORMATION = 0x0800;

    static int Main(string[] args)
    {
        // Real pixels: the coordinates match the screen and the screenshots.
        SetProcessDPIAware();
        if (args.Length == 0)
        {
            Console.Error.WriteLine("usage: windesk <command> ...");
            return 2;
        }
        try
        {
            return Run(args);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.ToString());
            return 1;
        }
    }

    static int Run(string[] args)
    {
        switch (args[0])
        {
            case "foreground":
                Console.WriteLine(Describe(GetForegroundWindow()));
                return 0;
            case "windows":
                foreach (IntPtr hwnd in VisibleWindows())
                {
                    Console.WriteLine(Describe(hwnd));
                }
                return 0;
            case "idle":
                Console.WriteLine(IdleMs());
                return 0;
            case "screen":
                Console.WriteLine(Screen.PrimaryScreen.Bounds.Width + "\t" + Screen.PrimaryScreen.Bounds.Height);
                return 0;
            case "click":
                Click(int.Parse(args[1]), int.Parse(args[2]), args.Length > 3 && args[3] == "right");
                return 0;
            case "keys":
                for (int i = 1; i < args.Length; i++)
                {
                    Key((ushort)(Keys)Enum.Parse(typeof(Keys), args[i], true));
                    Thread.Sleep(150);
                }
                return 0;
            case "jiggle":
                Jiggle(int.Parse(args[1]), int.Parse(args[2]));
                return 0;
            case "fullscreen":
                ShowForm(args[1], true, Rectangle.Empty);
                return 0;
            case "window":
                ShowForm(args[1], false, new Rectangle(int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4]), int.Parse(args[5])));
                return 0;
            case "activate":
                Activate(new IntPtr(long.Parse(args[1])));
                Console.WriteLine(Describe(GetForegroundWindow()));
                return 0;
            case "exists":
                {
                    IntPtr found = FindWindow(args[1], null);
                    Console.WriteLine(found == IntPtr.Zero ? "no" : Describe(found));
                    return found == IntPtr.Zero ? 3 : 0;
                }
            case "maximize":
                ShowWindow(new IntPtr(long.Parse(args[1])), SW_MAXIMIZE);
                return 0;
            case "client":
                {
                    IntPtr hwnd = new IntPtr(long.Parse(args[1]));
                    RECT rect;
                    GetClientRect(hwnd, out rect);
                    POINT origin = new POINT();
                    ClientToScreen(hwnd, ref origin);
                    Console.WriteLine(origin.X + "\t" + origin.Y + "\t" + rect.Right + "\t" + rect.Bottom);
                    return 0;
                }
            case "pixel":
                using (Bitmap one = new Bitmap(1, 1))
                {
                    using (Graphics graphics = Graphics.FromImage(one))
                    {
                        graphics.CopyFromScreen(int.Parse(args[1]), int.Parse(args[2]), 0, 0, new Size(1, 1));
                    }
                    Color color = one.GetPixel(0, 0);
                    Console.WriteLine(color.R + "," + color.G + "," + color.B);
                }
                return 0;
            case "shot":
                Shot(args[1]);
                return 0;
            case "tray":
                return Tray(uint.Parse(args[1]));
            case "procs":
                foreach (Process process in Process.GetProcessesByName(args[1]))
                {
                    string path = "";
                    string started = "";
                    try
                    {
                        path = process.MainModule.FileName;
                        started = process.StartTime.ToUniversalTime().ToString("o");
                    }
                    catch (Exception)
                    {
                        // Exiting, or not ours.
                    }
                    Console.WriteLine(process.Id + "\t" + started + "\t" + path);
                }
                return 0;
            case "version":
                Console.WriteLine(FileVersionInfo.GetVersionInfo(args[1]).ProductVersion);
                return 0;
            case "threads":
                Threads(int.Parse(args[1]), args[2]);
                return 0;
            case "monitor":
                Monitor(args[1], int.Parse(args[2]));
                return 0;
            default:
                Console.Error.WriteLine("unknown command " + args[0]);
                return 2;
        }
    }

    static string ProcessName(uint pid)
    {
        try
        {
            return Process.GetProcessById((int)pid).ProcessName;
        }
        catch (Exception)
        {
            return "?";
        }
    }

    static string Describe(IntPtr hwnd)
    {
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        StringBuilder title = new StringBuilder(256);
        GetWindowText(hwnd, title, 256);
        StringBuilder cls = new StringBuilder(256);
        GetClassName(hwnd, cls, 256);
        RECT rect;
        GetWindowRect(hwnd, out rect);
        return hwnd.ToInt64() + "\t" + pid + "\t" + ProcessName(pid) + "\t" + cls + "\t"
            + rect.Left + "," + rect.Top + "," + rect.Right + "," + rect.Bottom + "\t" + title;
    }

    static bool Cloaked(IntPtr hwnd)
    {
        int cloaked;
        return DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0;
    }

    /// <summary>
    /// The helper windows apps keep (Tauri's single-instance and event
    /// windows): layered and never given an opacity or a picture, so they
    /// draw nothing, click-through and never activated. Nobody sees one; an
    /// installer's or an app's window is none of these.
    /// </summary>
    static bool Helper(IntPtr hwnd)
    {
        int style = GetWindowLong(hwnd, GWL_EXSTYLE);
        int helper = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE;
        if ((style & helper) != helper)
        {
            return false;
        }
        uint key;
        byte alpha;
        uint flags;
        if (GetLayeredWindowAttributes(hwnd, out key, out alpha, out flags))
        {
            // Given an opacity: seen unless it is 0.
            return (flags & LWA_ALPHA) != 0 && alpha == 0;
        }
        return true;
    }

    /// <summary>On screen: visible, not minimized, not cloaked, not empty, not a helper.</summary>
    static List<IntPtr> VisibleWindows()
    {
        List<IntPtr> found = new List<IntPtr>();
        EnumWindows(delegate (IntPtr hwnd, IntPtr unused)
        {
            RECT rect;
            if (IsWindowVisible(hwnd) && !IsIconic(hwnd) && !Cloaked(hwnd) && !Helper(hwnd)
                && GetWindowRect(hwnd, out rect) && rect.Right > rect.Left && rect.Bottom > rect.Top)
            {
                found.Add(hwnd);
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    static uint IdleMs()
    {
        LASTINPUTINFO info = new LASTINPUTINFO();
        info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
        GetLastInputInfo(ref info);
        return unchecked(GetTickCount() - info.dwTime);
    }

    static void Send(INPUT[] inputs)
    {
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) != inputs.Length)
        {
            throw new Exception("SendInput failed: " + Marshal.GetLastWin32Error());
        }
    }

    static INPUT Mouse(uint flags, int dx, int dy)
    {
        INPUT input = new INPUT();
        input.type = INPUT_MOUSE;
        input.u.mi.dwFlags = flags;
        input.u.mi.dx = dx;
        input.u.mi.dy = dy;
        return input;
    }

    static INPUT Keyboard(ushort vk, bool up)
    {
        INPUT input = new INPUT();
        input.type = INPUT_KEYBOARD;
        input.u.ki.wVk = vk;
        input.u.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0;
        return input;
    }

    static void Click(int x, int y, bool right)
    {
        SetCursorPos(x, y);
        Thread.Sleep(200);
        // A real move first: some controls only take a click they saw come.
        Send(new INPUT[] { Mouse(MOUSEEVENTF_MOVE, 1, 0), Mouse(MOUSEEVENTF_MOVE, -1, 0) });
        Thread.Sleep(200);
        uint down = right ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
        uint up = right ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP;
        Send(new INPUT[] { Mouse(down, 0, 0) });
        Thread.Sleep(80);
        Send(new INPUT[] { Mouse(up, 0, 0) });
    }

    static void Key(ushort vk)
    {
        Send(new INPUT[] { Keyboard(vk, false) });
        Thread.Sleep(50);
        Send(new INPUT[] { Keyboard(vk, true) });
    }

    static void Jiggle(int seconds, int everyMs)
    {
        DateTime until = DateTime.UtcNow.AddSeconds(seconds);
        int direction = 1;
        while (DateTime.UtcNow < until)
        {
            Send(new INPUT[] { Mouse(MOUSEEVENTF_MOVE, 12 * direction, 0) });
            direction = -direction;
            Thread.Sleep(everyMs);
        }
    }

    /// <summary>
    /// Brings a window to the front. Windows only lets the process that got
    /// the last input do that: a real key press (Alt, which does nothing on
    /// its own) makes this process that one.
    /// </summary>
    static void Activate(IntPtr hwnd)
    {
        if (IsIconic(hwnd))
        {
            ShowWindow(hwnd, SW_RESTORE);
        }
        for (int attempt = 0; attempt < 10 && GetForegroundWindow() != hwnd; attempt++)
        {
            Send(new INPUT[] { Keyboard(VK_MENU, false), Keyboard(VK_MENU, true) });
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            Thread.Sleep(200);
        }
    }

    /// <summary>A window of its own, in front, until the process is stopped.</summary>
    static void ShowForm(string title, bool fullscreen, Rectangle bounds)
    {
        Application.EnableVisualStyles();
        Form form = new Form();
        form.Text = title;
        form.ShowInTaskbar = true;
        Label label = new Label();
        label.Text = title;
        label.AutoSize = true;
        label.Font = new Font(FontFamily.GenericSansSerif, 28);
        label.Location = new Point(40, 40);
        form.Controls.Add(label);
        if (fullscreen)
        {
            // A borderless fullscreen game: no frame, the whole monitor,
            // above everything (the taskbar too).
            form.FormBorderStyle = FormBorderStyle.None;
            form.WindowState = FormWindowState.Maximized;
            form.TopMost = true;
            form.BackColor = Color.FromArgb(20, 24, 38);
            label.ForeColor = Color.White;
        }
        else
        {
            form.StartPosition = FormStartPosition.Manual;
            form.Bounds = bounds;
            form.BackColor = Color.FromArgb(245, 244, 240);
        }
        form.Shown += delegate
        {
            // Started hidden (no console window for this process): Windows
            // gives the first ShowWindow the hidden state; this one shows it.
            ShowWindow(form.Handle, fullscreen ? SW_MAXIMIZE : SW_SHOWNORMAL);
            Activate(form.Handle);
            Console.WriteLine(Describe(form.Handle));
            Console.Out.Flush();
        };
        Application.Run(form);
    }

    static void Shot(string path)
    {
        Rectangle bounds = SystemInformation.VirtualScreen;
        using (Bitmap bitmap = new Bitmap(bounds.Width, bounds.Height))
        {
            using (Graphics graphics = Graphics.FromImage(bitmap))
            {
                graphics.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, bounds.Size);
            }
            bitmap.Save(path, ImageFormat.Png);
        }
    }

    /// <summary>
    /// The tray icon of a tray-icon (Tauri) app: its hidden window of class
    /// tray_icon_app, and the icon's id (1 for the app's first icon).
    /// </summary>
    static int Tray(uint pid)
    {
        IntPtr owner = IntPtr.Zero;
        EnumWindows(delegate (IntPtr hwnd, IntPtr unused)
        {
            uint windowPid;
            GetWindowThreadProcessId(hwnd, out windowPid);
            StringBuilder cls = new StringBuilder(64);
            GetClassName(hwnd, cls, 64);
            if (windowPid == pid && cls.ToString() == "tray_icon_app")
            {
                owner = hwnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        if (owner == IntPtr.Zero)
        {
            Console.WriteLine("none");
            return 3;
        }
        for (uint id = 1; id <= 4; id++)
        {
            NOTIFYICONIDENTIFIER identifier = new NOTIFYICONIDENTIFIER();
            identifier.cbSize = (uint)Marshal.SizeOf(typeof(NOTIFYICONIDENTIFIER));
            identifier.hWnd = owner;
            identifier.uID = id;
            RECT rect;
            int result = Shell_NotifyIconGetRect(ref identifier, out rect);
            if (result == 0)
            {
                Console.WriteLine(owner.ToInt64() + "\t" + id + "\t" + rect.Left + "\t" + rect.Top + "\t" + rect.Right + "\t" + rect.Bottom);
                return 0;
            }
        }
        // The icon exists but Windows says nowhere (hidden in the overflow).
        Console.WriteLine(owner.ToInt64() + "\thidden");
        return 4;
    }

    static void Threads(int pid, string prefix)
    {
        foreach (ProcessThread thread in Process.GetProcessById(pid).Threads)
        {
            IntPtr handle = OpenThread(THREAD_QUERY_LIMITED_INFORMATION, false, (uint)thread.Id);
            if (handle == IntPtr.Zero)
            {
                continue;
            }
            IntPtr description;
            string name = "";
            if (GetThreadDescription(handle, out description) >= 0 && description != IntPtr.Zero)
            {
                name = Marshal.PtrToStringUni(description);
                LocalFree(description);
            }
            if (name.StartsWith(prefix))
            {
                Console.WriteLine(thread.Id + "\t" + name + "\t" + GetThreadPriority(handle) + "\t" + thread.BasePriority + "\t" + thread.PriorityLevel);
            }
            CloseHandle(handle);
        }
    }

    static void Monitor(string path, int seconds)
    {
        DateTime started = DateTime.UtcNow;
        DateTime until = started.AddSeconds(seconds);
        List<IntPtr> shown = VisibleWindows();
        HashSet<IntPtr> seen = new HashSet<IntPtr>(shown);
        IntPtr front = GetForegroundWindow();
        using (StreamWriter log = new StreamWriter(path, false, new UTF8Encoding(false)))
        {
            log.AutoFlush = true;
            log.WriteLine("0\tfront\t" + Describe(front));
            foreach (IntPtr hwnd in seen)
            {
                log.WriteLine("0\tvisible\t" + Describe(hwnd));
            }
            log.WriteLine("0\tstarted");
            while (DateTime.UtcNow < until)
            {
                long ms = (long)(DateTime.UtcNow - started).TotalMilliseconds;
                IntPtr now = GetForegroundWindow();
                if (now != front)
                {
                    front = now;
                    log.WriteLine(ms + "\tfront\t" + Describe(now));
                }
                List<IntPtr> visible = VisibleWindows();
                foreach (IntPtr hwnd in visible)
                {
                    if (seen.Add(hwnd))
                    {
                        log.WriteLine(ms + "\tnew\t" + Describe(hwnd));
                    }
                }
                foreach (IntPtr hwnd in shown)
                {
                    if (!visible.Contains(hwnd))
                    {
                        log.WriteLine(ms + "\tgone\t" + hwnd.ToInt64());
                    }
                }
                shown = visible;
                Thread.Sleep(100);
            }
            log.WriteLine((long)(DateTime.UtcNow - started).TotalMilliseconds + "\tdone");
        }
    }
}
