// 声声入画.exe：只做一件事，把同一个文件夹里的 runtime\pythonw.exe app\server.py 起起来（带上给它的参数），然后自己退。
// 打包.py 用 Windows 自带的 C# 编译器（.NET Framework 4 的 csc.exe）编它，所以只用 C# 5 的写法。
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Win32;

[assembly: AssemblyTitle("声声入画")]
[assembly: AssemblyDescription("把一首歌的分轨做成一整张会动的画")]
[assembly: AssemblyProduct("声声入画")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

static class Starter
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr hwnd, string text, string caption, uint type);

    // 报错框的字：Windows 的区域、语言列表第一位、显示语言有一样是中文的用中文，别的用英文（跟 i18n.py 没设过语言时一样；
    // 显示语言是英文、区域和语言列表是中文的人不少。这时页面还没起来，设置.json 里选的语言管不到这里）
    static readonly bool Zh = IsZh();
    static string Name { get { return Zh ? "声声入画" : "Stemscape"; } }

    static bool IsZh()
    {
        if (CultureInfo.CurrentCulture.TwoLetterISOLanguageName == "zh" || CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh")
            return true;
        try
        {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Control Panel\International\User Profile"))
            {
                string[] v = k == null ? null : k.GetValue("Languages") as string[];
                return v != null && v.Length > 0 && v[0].StartsWith("zh", StringComparison.OrdinalIgnoreCase);
            }
        }
        catch (Exception)
        {
            return false;
        }
    }

    // 命令行里程序自己的名字后面那一截，原样交下去（不拆开再拼，带空格、带引号的参数不会走样）
    static string Tail()
    {
        string c = Environment.CommandLine;
        int i = 0;
        if (c.Length > 0 && c[0] == '"')
        {
            i = c.IndexOf('"', 1);
            i = i < 0 ? c.Length : i + 1;
        }
        else
        {
            while (i < c.Length && c[i] != ' ' && c[i] != '\t') i++;
        }
        return c.Substring(i).Trim();
    }

    [STAThread]
    static int Main()
    {
        string here = AppDomain.CurrentDomain.BaseDirectory;
        string py = Path.Combine(here, "runtime", "pythonw.exe");
        string app = Path.Combine(here, "app", "server.py");
        if (!File.Exists(py) || !File.Exists(app))
        {
            string miss = File.Exists(py) ? app : py;
            MessageBoxW(IntPtr.Zero, Zh
                ? "少了文件：\n" + miss + "\n\n「声声入画.exe」要跟 app、runtime 两个文件夹放在一起，挪的时候整个文件夹一起挪。"
                : "A file is missing:\n" + miss + "\n\n声声入画.exe has to stay together with the app and runtime folders. To move it, move the whole folder.",
                Name, 0x10);
            return 1;
        }
        try
        {
            ProcessStartInfo si = new ProcessStartInfo(py, ("\"" + app + "\" " + Tail()).Trim());
            si.UseShellExecute = false;
            si.CreateNoWindow = true;
            si.WorkingDirectory = here;
            Process.Start(si);
            return 0;
        }
        catch (Exception e)
        {
            MessageBoxW(IntPtr.Zero, (Zh ? "起不来：" : "Couldn't start: ") + e.Message, Name, 0x10);
            return 1;
        }
    }
}
