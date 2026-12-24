using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using Microsoft.Win32;

// Local, fixed actions for unfinished speech. No shell, URLs, or user arguments.
static class LiveAction {
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll",SetLastError=true)] static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
 [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left,Top,Right,Bottom; }
 [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
 static readonly Dictionary<string,string[]> Names=new Dictionary<string,string[]> {
   {"wechat",new[]{"WeChat.exe","Weixin.exe"}}, {"notepad",new[]{"notepad.exe"}},
   {"calc",new[]{"calc.exe"}}, {"edge",new[]{"msedge.exe"}}, {"chrome",new[]{"chrome.exe"}},
   {"code",new[]{"Code.exe"}}
 };
 static readonly Dictionary<string,string[]> Locations=new Dictionary<string,string[]> {
   {"wechat",new[]{@"Tencent\WeChat\WeChat.exe",@"Tencent\Weixin\Weixin.exe"}},
   {"edge",new[]{@"Microsoft\Edge\Application\msedge.exe"}},
   {"chrome",new[]{@"Google\Chrome\Application\chrome.exe"}},
   {"code",new[]{@"Programs\Microsoft VS Code\Code.exe"}},
   {"notepad",new[]{"notepad.exe"}}, {"calc",new[]{"calc.exe"}}
 };
 static string Valid(string path,string[] names) {
   if(String.IsNullOrWhiteSpace(path))return null;
   path=path.Trim();
   if(path.Length>=2&&path[0]=='"'&&path[path.Length-1]=='"')path=path.Substring(1,path.Length-2);
   if(!Regex.IsMatch(path,@"^[A-Za-z]:\\") || !File.Exists(path))return null;
   foreach(var name in names)if(String.Equals(Path.GetFileName(path),name,StringComparison.OrdinalIgnoreCase))return path;
   return null;
 }
 static string FindApp(string id) {
   string[] names,locations;
   if(!Names.TryGetValue(id,out names)||!Locations.TryGetValue(id,out locations))return null;
   foreach(var name in names)foreach(var hive in new[]{RegistryHive.CurrentUser,RegistryHive.LocalMachine})
     foreach(var view in new[]{RegistryView.Registry64,RegistryView.Registry32}) {
       try {
         using(var root=RegistryKey.OpenBaseKey(hive,view))
         using(var key=root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\"+name)) {
           var found=Valid(key==null?null:key.GetValue(null) as string,names);
           if(found!=null)return found;
         }
       } catch(IOException){} catch(UnauthorizedAccessException){}
     }
   foreach(var folder in new[]{Environment.SpecialFolder.System,Environment.SpecialFolder.ProgramFiles,
       Environment.SpecialFolder.ProgramFilesX86,Environment.SpecialFolder.LocalApplicationData}) {
     var basePath=Environment.GetFolderPath(folder);
     if(String.IsNullOrEmpty(basePath))continue;
     foreach(var relative in locations) {
       var found=Valid(Path.Combine(basePath,relative),names);
       if(found!=null)return found;
     }
   }
   return null;
 }
 static int Scroll(string[] args) {
   long raw,barRaw;uint pid,actual;
   if(args.Length!=6 || (args[2]!="up"&&args[2]!="down") ||
      !Int64.TryParse(args[3],out raw)||!UInt32.TryParse(args[4],out pid)||!Int64.TryParse(args[5],out barRaw))return 2;
   var target=new IntPtr(raw);var bar=new IntPtr(barRaw);
   if(!IsWindow(target)||!IsWindowVisible(target))return 3;
   GetWindowThreadProcessId(target,out actual);
   if(actual!=pid)return 3;
   var foreground=GetForegroundWindow();
   if(foreground!=target&&foreground!=bar)return 3;
   Rect r;if(!GetWindowRect(target,out r))return 3;
   var p=new Point{X=r.Left+(r.Right-r.Left)/2,Y=r.Top+(r.Bottom-r.Top)/2};
   var child=WindowFromPoint(p);
   if(child==IntPtr.Zero||GetAncestor(child,2)!=target)child=target;
   int xy=unchecked((p.Y<<16)|(p.X&0xffff));
   int wheel=unchecked((args[2]=="up"?120:-120)<<16);
   return PostMessage(child,0x020A,new IntPtr(wheel),new IntPtr(xy))?0:4;
 }
 [DllImport("user32.dll")] static extern void keybd_event(byte vk,byte scan,uint flags,UIntPtr extra);
 const uint KEYUP=0x0002;
 static int PressCombo(string combo) {
   byte[] keys=null;
   switch(combo){
     case "alt+left": keys=new byte[]{0x12,0x25};break;
     case "alt+tab": keys=new byte[]{0x12,0x09};break;
     case "ctrl+tab": keys=new byte[]{0x11,0x09};break;
     case "ctrl+shift+tab": keys=new byte[]{0x11,0x10,0x09};break;
     default:return 2;
   }
   foreach(var k in keys){keybd_event(k,0,0,UIntPtr.Zero);System.Threading.Thread.Sleep(25);}
   for(int i=keys.Length-1;i>=0;i--){keybd_event(keys[i],0,KEYUP,UIntPtr.Zero);System.Threading.Thread.Sleep(25);}
   return 0;
 }
 static int Media(string key) {
   byte vk=0;
   switch(key){case "volumeup":vk=0xAF;break;case "volumedown":vk=0xAE;break;case "mute":vk=0xAD;break;default:return 2;}
   int times=key=="volumeup"?2:1;
   for(int i=0;i<times;i++){keybd_event(vk,0,0,UIntPtr.Zero);keybd_event(vk,0,KEYUP,UIntPtr.Zero);System.Threading.Thread.Sleep(40);}
   return 0;
 }
 static string AliasId(string name) {
   var n=name.Trim().ToLowerInvariant();
   if(n=="微信"||n=="wechat"||n=="weixin")return "wechat";
   if(n=="记事本"||n=="notepad")return "notepad";
   if(n=="计算器"||n=="calc"||n=="calculator")return "calc";
   if(n=="edge"||n=="微软edge"||n=="浏览器")return "edge";
   if(n=="chrome"||n=="谷歌浏览器")return "chrome";
   if(n=="vs code"||n=="vscode"||n=="visual studio code"||n=="code")return "code";
   return null;
 }
 static string ShortcutByName(string name) {
   string[] roots={Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms),
                   Environment.GetFolderPath(Environment.SpecialFolder.Programs)};
   string prefix=null;int prefixCount=0;
   foreach(var root in roots){
     if(String.IsNullOrEmpty(root)||!Directory.Exists(root))continue;
     try{
       foreach(var f in Directory.EnumerateFiles(root,"*.lnk",SearchOption.AllDirectories)){
         var stem=Path.GetFileNameWithoutExtension(f);
         if(String.Equals(stem,name,StringComparison.OrdinalIgnoreCase))return f;
         if(stem.StartsWith(name,StringComparison.OrdinalIgnoreCase)){prefixCount++;prefix=f;}
       }
     }catch(IOException){}catch(UnauthorizedAccessException){}
   }
   return prefixCount==1?prefix:null;
 }
 static int OpenName(string name) {
   if(String.IsNullOrWhiteSpace(name))return 2;
   name=name.Trim();
   if(name.Length<2||name.Length>40||!Regex.IsMatch(name,@"^[A-Za-z0-9\u4e00-\u9fff ._+()-]+$"))return 2;
   var alias=AliasId(name);
   if(alias!=null){var p=FindApp(alias);if(p!=null){Process.Start(new ProcessStartInfo(p){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(p)});return 0;}}
   // Fixed system utilities only (never an arbitrary user-supplied path).
   var lower=name.ToLowerInvariant();
   if(lower=="设置"){Process.Start(new ProcessStartInfo("ms-settings:"){UseShellExecute=true});return 0;}
   if(lower=="控制面板"){Process.Start(new ProcessStartInfo("control.exe"){UseShellExecute=false});return 0;}
   var sys=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase){
     {"画图","mspaint.exe"},{"小画家","mspaint.exe"},{"paint","mspaint.exe"},{"mspaint","mspaint.exe"},
     {"资源管理器","explorer.exe"},{"文件资源管理器","explorer.exe"},{"我的电脑","explorer.exe"},{"explorer","explorer.exe"},
     {"任务管理器","taskmgr.exe"},{"taskmgr","taskmgr.exe"},{"终端","powershell.exe"},{"powershell","powershell.exe"},
     {"命令提示符","cmd.exe"},{"cmd","cmd.exe"},{"写字板","wordpad.exe"},{"wordpad","wordpad.exe"}
   };
   string exe;if(sys.TryGetValue(name,out exe)){Process.Start(new ProcessStartInfo(exe){UseShellExecute=false});return 0;}
   // App Paths registration.
   foreach(var hive in new[]{RegistryHive.CurrentUser,RegistryHive.LocalMachine})
     foreach(var view in new[]{RegistryView.Registry64,RegistryView.Registry32}) {
       try{
         using(var root=RegistryKey.OpenBaseKey(hive,view))
         using(var key=root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\"+name+".exe")){
           var found=Valid(key==null?null:key.GetValue(null) as string,new[]{name+".exe"});
           if(found!=null){Process.Start(new ProcessStartInfo(found){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(found)});return 0;}
         }
       }catch(IOException){}catch(UnauthorizedAccessException){}
     }
   var lnk=ShortcutByName(name);
   if(lnk!=null){Process.Start(new ProcessStartInfo(lnk){UseShellExecute=true});return 0;}
   return 3;
 }
 public static int Run(string[] args) {
   try {
     if(args.Length==3&&args[1]=="open") {
       var path=FindApp(args[2]);if(path==null)return 3;
       Process.Start(new ProcessStartInfo(path){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(path)});
       return 0;
     }
     if(args.Length==3&&args[1]=="open-name")return OpenName(args[2]);
     if(args.Length==3&&args[1]=="hotkey")return PressCombo(args[2]);
     if(args.Length==3&&args[1]=="media")return Media(args[2]);
     if(args.Length>1&&args[1]=="scroll")return Scroll(args);
   } catch(Exception) { return 4; }
   return 2;
 }
}
