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
 public static int Run(string[] args) {
   try {
     if(args.Length==3&&args[1]=="open") {
       var path=FindApp(args[2]);if(path==null)return 3;
       Process.Start(new ProcessStartInfo(path){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(path)});
       return 0;
     }
     if(args.Length>1&&args[1]=="scroll")return Scroll(args);
   } catch(Exception) { return 4; }
   return 2;
 }
}
