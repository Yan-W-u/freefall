using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Input;
using System.Windows.Controls;
using System.Windows.Threading;
using Ellipse = System.Windows.Shapes.Ellipse;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Speech.Recognition;
using System.Speech.Synthesis;
using System.Globalization;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Linq;
using System.Collections.Generic;
using System.Text.RegularExpressions;

class Bar {
 [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd,int id,uint mods,uint key);
 [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr hwnd,uint flags);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
 // The transparent layered window lets pointer input pass through its entire surface.
 [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr handle,int index);
 [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr handle,int index,int value);
 [DllImport("user32.dll")] static extern bool GetCursorPos(out Point32 point);
 [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
 [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
 [StructLayout(LayoutKind.Sequential)] struct Point32{public int X,Y;}
 static Window edge;
 static bool localDrive;
 static DispatcherTimer edgeTimer;
 static TranslateTransform edgeShift;
 static Canvas edgeFx;
 static Ellipse edgeHalo;
 static Ellipse[] edgeTrail;
 static Point[] edgeTrailPos;
 static Point edgeLastPoint;
 static bool edgeHasPoint,edgeDown;
 static double edgeHeat;
 static void StopEdgeMotion(){
   if(edgeTimer!=null){edgeTimer.Stop();edgeTimer.Tick-=EdgeTick;edgeTimer=null;}
   if(edgeShift!=null){edgeShift.BeginAnimation(TranslateTransform.XProperty,null);edgeShift.BeginAnimation(TranslateTransform.YProperty,null);edgeShift=null;}
   edgeFx=null;edgeHalo=null;edgeTrail=null;edgeTrailPos=null;edgeHeat=0;edgeHasPoint=false;
 }
 static void EdgeRipple(Point p){
   var fx=edgeFx;
   var ring=new Ellipse{Width=22,Height=22,Stroke=Brushes.LightSkyBlue,StrokeThickness=1.4};
   ring.RenderTransform=new ScaleTransform(.38,.38,11,11);Canvas.SetLeft(ring,p.X-11);Canvas.SetTop(ring,p.Y-11);fx.Children.Add(ring);
   var d=TimeSpan.FromMilliseconds(360);var ease=new CubicEase{EasingMode=EasingMode.EaseOut};
   var grow=new DoubleAnimation(.38,2.35,d){EasingFunction=ease};
   var st=(ScaleTransform)ring.RenderTransform;st.BeginAnimation(ScaleTransform.ScaleXProperty,grow);st.BeginAnimation(ScaleTransform.ScaleYProperty,grow);
   var fade=new DoubleAnimation(.82,0,d){EasingFunction=ease};fade.Completed+=(s,e)=>fx.Children.Remove(ring);ring.BeginAnimation(UIElement.OpacityProperty,fade);
 }
 static void EdgeTick(object sender,EventArgs e){
   if(edgeFx==null)return;
   if(!SystemParameters.ClientAreaAnimation){edgeFx.Visibility=Visibility.Collapsed;StopEdgeMotion();return;}
   Point32 m;if(!GetCursorPos(out m))return;
   var p=edge.PointFromScreen(new Point(m.X,m.Y));short k=GetAsyncKeyState(1);
   bool inside=p.X>=0&&p.Y>=0&&p.X<=edge.Width&&p.Y<=edge.Height,down=(k&0x8000)!=0,pressed=(k&1)!=0;
   if(!inside){edgeHasPoint=false;edgeFx.Visibility=Visibility.Collapsed;edgeDown=down;return;}
   bool entering=!edgeHasPoint,moved=entering||Math.Abs(p.X-edgeLastPoint.X)>.05||Math.Abs(p.Y-edgeLastPoint.Y)>.05;
   if(moved){
     if(edgeHasPoint)for(int i=edgeTrail.Length-1;i>=0;i--){
       Point t=i==0?edgeLastPoint:edgeTrailPos[i-1],c=edgeTrailPos[i];
       edgeTrailPos[i]=new Point(c.X+(t.X-c.X)*.6,c.Y+(t.Y-c.Y)*.6);
       Canvas.SetLeft(edgeTrail[i],edgeTrailPos[i].X-edgeTrail[i].Width/2);Canvas.SetTop(edgeTrail[i],edgeTrailPos[i].Y-edgeTrail[i].Height/2);
     }else{for(int i=0;i<edgeTrail.Length;i++)edgeTrailPos[i]=p;edgeHeat=0;}
     if(edgeHasPoint)edgeHeat=1;
     edgeLastPoint=p;edgeHasPoint=true;
     Canvas.SetLeft(edgeHalo,p.X-edgeHalo.Width/2);Canvas.SetTop(edgeHalo,p.Y-edgeHalo.Height/2);
     edgeFx.Visibility=Visibility.Visible;
   }
   if(moved||edgeHeat>0){
     if(!moved)edgeHeat*=.78;
     if(edgeHeat<.02)edgeHeat=0;
     for(int i=0;i<edgeTrail.Length;i++)edgeTrail[i].Opacity=(.22-i*.06)*edgeHeat;
   }
   if(!entering&&(!down?pressed:!edgeDown))EdgeRipple(p);
   edgeDown=down;
 }
 static void DisplayEdge(bool active){
   if(!active){StopEdgeMotion();if(edge!=null){var old=edge;edge=null;old.Close();}return;}
   if(edge!=null)return;
   bool animate=SystemParameters.ClientAreaAnimation;
   var gradient=new LinearGradientBrush();
   gradient.StartPoint=new Point(0,0);
   gradient.EndPoint=new Point(1,.65);
   gradient.SpreadMethod=GradientSpreadMethod.Repeat;
   var colors=new[]{"#72E6FF","#82ABFF","#B29AFF","#72E6FF"};
   for(int i=0;i<colors.Length;i++)
     gradient.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(colors[i]),i/3.0));
   if(animate){
     var shift=new TranslateTransform();
     edgeShift=shift;
     gradient.RelativeTransform=shift;
     var speed=TimeSpan.FromSeconds(7);
     shift.BeginAnimation(TranslateTransform.XProperty,new DoubleAnimation(0,1,speed){RepeatBehavior=RepeatBehavior.Forever});
     shift.BeginAnimation(TranslateTransform.YProperty,new DoubleAnimation(0,.65,speed){RepeatBehavior=RepeatBehavior.Forever});
   }
   var layers=new Grid{IsHitTestVisible=false};
   foreach(int width in new[]{12,6,2})
     layers.Children.Add(new Border{BorderBrush=gradient,BorderThickness=new Thickness(width),
       CornerRadius=new CornerRadius(14),Opacity=width==2?.9:width==6?.16:.06});
   var glow=new RadialGradientBrush();
   glow.GradientStops.Add(new GradientStop(Color.FromArgb(60,98,230,255),0));
   glow.GradientStops.Add(new GradientStop(Color.FromArgb(26,126,171,255),.45));
   glow.GradientStops.Add(new GradientStop(Color.FromArgb(0,180,143,255),1));
   glow.Freeze();
   edgeFx=new Canvas{Visibility=Visibility.Collapsed};
   edgeHalo=new Ellipse{Width=104,Height=104,Fill=glow};
   edgeFx.Children.Add(edgeHalo);
   edgeTrail=new Ellipse[4];edgeTrailPos=new Point[4];
   for(int i=0;i<edgeTrail.Length;i++){
     var dot=new Ellipse{Width=34-i*7,Height=34-i*7,Fill=glow};
     edgeTrail[i]=dot;edgeFx.Children.Add(dot);
   }
   layers.Children.Add(edgeFx);
   edge=new Window{WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,
     WindowStartupLocation=WindowStartupLocation.Manual,Left=0,Top=0,
     Width=SystemParameters.PrimaryScreenWidth,Height=SystemParameters.PrimaryScreenHeight,
     Title="Freefall 控制中",AllowsTransparency=true,Background=Brushes.Transparent,
     ShowInTaskbar=false,ShowActivated=false,Focusable=false,Topmost=true,Content=layers};
   var handle=new WindowInteropHelper(edge).EnsureHandle();
   const int extendedStyle=-20, transparent=0x20,toolWindow=0x80,noActivate=0x08000000;
   SetWindowLong(handle,extendedStyle,GetWindowLong(handle,extendedStyle)|transparent|toolWindow|noActivate);
   SetWindowDisplayAffinity(handle,0x11);
   edge.Closed+=(s,e)=>{if(ReferenceEquals(edge,s)){edge=null;StopEdgeMotion();}};
   edge.Show();
   if(animate){
     edgeDown=(GetAsyncKeyState(1)&0x8000)!=0;
     edgeTimer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(16)};
     edgeTimer.Tick+=EdgeTick;edgeTimer.Start();
   }
 }
 static Window w;
 static TextBox input;
 static TextBlock hint, message;
 static Button mode,mic;
 static bool drive=true, running, confirming, pending;
 static string destination, model, guideConsent;
 static DateTime guideUntil;
 static SpeechRecognitionEngine speech;
 static bool voiceBusy;
 static bool online;
 static string selectedDevice;
 static string selectedEngine="sensevoice";
 static string selectedModel="qwen3-asr:0.6b";
 static string voiceStartupError;
 static SpeechSynthesizer voiceReader;
 static bool ttsPausedMic;
 static int collabUtterSeq;
 static readonly Dictionary<int,int> segMap=new Dictionary<int,int>();
 static bool speakReplies=Environment.GetEnvironmentVariable("FREEFALL_SPEAK_REPLIES")=="1";
 static int recordingId;
 static bool finishing;
 static readonly System.Windows.Threading.DispatcherTimer limit =
   new System.Windows.Threading.DispatcherTimer { Interval=TimeSpan.FromSeconds(300) };
 static System.Diagnostics.Process voiceProc;
 static volatile bool voiceCancel;
 static volatile bool voiceStopRequested;
 static readonly object voiceLock = new object();
 static IntPtr previous,hwnd;
 static JavaScriptSerializer js=new JavaScriptSerializer{MaxJsonLength=6000000};
 static T Find<T>(string name){return (T)w.FindName(name);}
 static void Visible(string name,bool show){Find<UIElement>(name).Visibility=show?Visibility.Visible:Visibility.Collapsed;}
 static void Send(object data){Console.WriteLine(js.Serialize(data));Console.Out.Flush();}
 static void Tell(string text,bool ask=false){
   confirming=ask;
   message.Text=text;
   Visible("Detail",!String.IsNullOrWhiteSpace(text));
   Visible("Choices",ask);
 }
 static void Speak(string text){
   if(!speakReplies || String.IsNullOrWhiteSpace(text) || text.StartsWith("已停止"))return;
   try {
     if(voiceReader==null){
       voiceReader=new SpeechSynthesizer();
       voiceReader.SpeakStarted+=(s,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
         if(continuousMic){ttsPausedMic=true;contWantStart=false;continuousMic=false;WriteCont("pause");Refresh();}
       }));
       voiceReader.SpeakCompleted+=(s,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
         if(ttsPausedMic){ttsPausedMic=false;if(collabActive&&contReady)StartContinuousMicInternal();}
       }));
     }
     voiceReader.SpeakAsyncCancelAll();
     voiceReader.SpeakAsync(text);
   } catch {}
 }
 static void EndVoice(){
   lock(voiceLock){
     voiceCancel=true;
     try { if(voiceProc!=null && !voiceProc.HasExited) voiceProc.Kill(); } catch {}
     if(voiceProc==null) voiceBusy=false;
   }
 }
 static void EndMic(){
   EndLiveVoice();
   limit.Stop();
   finishing=false;
   recordingId++;
   if(listening)ReleaseRecognizer();
   EndVoice();
   voiceBusy=false;
   voiceProc=null;
   var old=speech;
   speech=null;
   mic.Content="\uE720";
   if(old!=null){
     try { old.RecognizeAsyncCancel(); } catch(InvalidOperationException) {}
     old.Dispose();
   }
 }
 // DirectShow reports localized device names, and "default" is not a valid
 // dshow id. Enumerate the installed audio capture devices instead; allow an
 // explicit override through FREEFALL_AUDIO_DEVICE for multi-microphone setups.
 static string[] Devices(){


   try {
     var info=new System.Diagnostics.ProcessStartInfo("ffmpeg","-hide_banner -list_devices true -f dshow -i dummy");
     info.RedirectStandardError=true;info.RedirectStandardOutput=true;info.UseShellExecute=false;info.CreateNoWindow=true;
     info.StandardErrorEncoding=new UTF8Encoding(false);info.StandardOutputEncoding=new UTF8Encoding(false);
     using(var p=System.Diagnostics.Process.Start(info)){
       var text=p.StandardError.ReadToEnd()+p.StandardOutput.ReadToEnd();
       p.WaitForExit(5000);
       var matches=Regex.Matches(text,"\"([^\"]+)\" \\(audio\\)");
       return matches.Cast<Match>().Select(m=>m.Groups[1].Value).ToArray();
     }
   } catch {}
   return new string[0];
 }
 static string VoiceHostPort(){ 
   var env=Environment.GetEnvironmentVariable("FREEFALL_DSH_CONTROL_PORT");
   return String.IsNullOrWhiteSpace(env)?"8767":env;
 }
 static void InsertVoice(string text){
   if(String.IsNullOrWhiteSpace(text)){Tell("没有识别出文字，请重试。");return;}
   input.SelectedText=text.Trim();
   input.CaretIndex=input.SelectionStart+input.SelectionLength;
   input.Focus();
   Tell("");
 }
 static void StopListening(){
   if(speech==null || finishing)return;
   EndLiveVoice();
   finishing=true;
   limit.Stop();
   Tell("正在整理文字…");
   speech.RecognizeAsyncStop();
 }
 static void Listen(Stream fixture=null){
   try {
     var engine=new SpeechRecognitionEngine(new CultureInfo("zh-CN"));
     speech=engine;
     engine.LoadGrammar(new DictationGrammar());
     if(fixture==null)engine.SetInputToDefaultAudioDevice();
     else engine.SetInputToWaveStream(fixture);
     bool recognized=false;
     int peak=0;
     engine.AudioLevelUpdated+=(sender,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
       if(engine!=speech||finishing)return;
       peak=Math.Max(peak,e.AudioLevel);
       int bars=Math.Min(10,(e.AudioLevel+4)/5);
       Tell("正在听  "+new string('▮',bars)+new string('·',10-bars)+"   再点麦克风结束");
     }));
     engine.SpeechRecognized+=(sender,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
       if(engine!=speech || running)return;
       recognized=true;
       InsertVoice(e.Result.Text);
       if(e.Result.Confidence>=0.8)LivePartial(e.Result.Text);
     }));
     engine.RecognizeCompleted+=(sender,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
       if(engine!=speech)return;
       limit.Stop();
       EndLiveVoice();
       speech=null;
       finishing=false;
       engine.Dispose();
       mic.Content="\uE720";
       if(e.Error!=null)Tell("听写失败："+e.Error.Message);
       else if(!recognized)Tell(peak==0?"没有检测到声音。右键麦克风选择其他录音设备。":"没有听清，请重试或右键麦克风切换设备。");
       else Tell("");
     }));
     Tell("正在听 · 系统默认麦克风");
     mic.Content="\uE71A";
     engine.RecognizeAsync(RecognizeMode.Multiple);
     if(fixture==null)BeginLiveVoice();
     limit.Start();
   } catch(Exception e){
     EndMic();
     Tell("本机听写启动失败："+e.Message+"。右键麦克风可切换设备。");
   }
 }
 static System.Diagnostics.Process recognizer;
 static System.Diagnostics.Process qwenInstaller;
 static bool useWindows, listening;
 static void ReleaseRecognizer(){
   var worker=recognizer;
   recognizer=null;
   listening=false;
   if(worker==null)return;
   try { worker.StandardInput.Close(); } catch(IOException) {}
 }
 static string voiceDraft,voiceExpected;
 static bool prewarmed;
 static int voiceSequence,activeVoiceId,lastVoiceId;
 static string liveNotice;
 static void BeginLiveVoice(){
   EndLiveVoice();
   liveNotice=null;
   lastVoiceId=++voiceSequence;
   activeVoiceId=drive?lastVoiceId:0;
 }
 static void EndLiveVoice(){
   if(activeVoiceId==0)return;
   Send(new {action="voice-end",id=activeVoiceId});
   activeVoiceId=0;
 }
 static void LivePartial(string partial){
   if(activeVoiceId==0||!drive||running||pending)return;
   uint pid=0;GetWindowThreadProcessId(previous,out pid);
   Send(new {action="voice-partial",id=activeVoiceId,text=partial,drive=true,
     window=previous.ToInt64().ToString(),pid=pid.ToString(),bar=hwnd.ToInt64().ToString()});
 }
 static string FirstStep(string partial){
   var text=(partial??"").Trim();
   if(text.Length<3 || Regex.IsMatch(text,"删除|删掉|发送|发出去|付款|支付|转账|清空|格式化|卸载|关机|重启|不要|别|算了|取消|停止"))return null;
   var open=Regex.Match(text,"^(?:帮我|请|麻烦)?(?:打开|启动|切到|切换到|进入)([^，。；、,.!?！？]{1,24}?)(?:然后|接着|再|[，。；、,.!?！？]|$)");
   if(open.Success && open.Groups[1].Value.Trim().Length>0)return "打开"+open.Groups[1].Value.Trim();
   var scroll=Regex.Match(text,"^(?:帮我|请)?(?:往|向)?(上|下)(?:翻|滚动|滑)");
   return scroll.Success?"往"+scroll.Groups[1].Value+"翻":null;
 }
 static int voiceStart,voiceLength;
 static void PreviewVoice(string text){
   if(input.Text!=voiceExpected){Tell("输入已修改，已保留你的编辑。");return;}
   input.Select(voiceStart,voiceLength);
   input.SelectedText=text;
   voiceLength=text.Length;
   voiceExpected=input.Text;
   input.Select(voiceStart+voiceLength,0);
   input.ScrollToEnd();
 }
 static void VoiceResponse(string line){
   if(!listening){
     if(line.StartsWith("error ")){voiceStartupError=line.Substring(6);Tell(voiceStartupError);}
     return;
   }
   int level;
   if(line.StartsWith("level ") && int.TryParse(line.Substring(6),out level)){
     Tell(liveNotice??("正在听  "+new string('▮',level)+new string('·',10-level)+"   再点停止"));
   } else if(line.StartsWith("partial ")){
     var partial=line.Substring(8);
     PreviewVoice(partial);
     if(input.Text==voiceExpected)LivePartial(partial);
     if(!prewarmed && partial.Trim().Length>=3 && input.Text==voiceExpected){
       prewarmed=true;
       Send(new {action="prewarm",text=partial});
     }
     var step=FirstStep(partial);
     if(step!=null && input.Text==voiceExpected && liveNotice==null)Tell("识别到第一步："+step+" · 继续说…");
   } else if(line=="decoding"){
     Tell("正在识别…");
   } else if(line.StartsWith("text ") || line.StartsWith("error ")){
     EndLiveVoice();
     listening=false;
     voiceBusy=false;
     mic.Content="\uE720";
     if(line.StartsWith("text ") && line.Length>5){
       Tell("");PreviewVoice(line.Substring(5));input.Focus();
     } else {
       if(input.Text==voiceExpected)input.Text=voiceDraft;
       Tell(line.StartsWith("error ")?line.Substring(6):"没有识别出文字，请重试。");
     }
   }
 }
 static void WarmVoice(){
   if(recognizer!=null || online || useWindows)return;
   voiceStartupError=null;
   var dir=AppDomain.CurrentDomain.BaseDirectory;
   var python=Path.GetFullPath(Path.Combine(dir,@"..\.venv\Scripts\python.exe"));
   var voiceArgs="-X utf8 -u voice.py";
   if(selectedEngine=="qwen3")voiceArgs+=" --engine qwen3 --model "+selectedModel;
   var start=new System.Diagnostics.ProcessStartInfo(python,voiceArgs){
     WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,
     RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=Encoding.UTF8
   };
   try{
     var worker=System.Diagnostics.Process.Start(start);
     recognizer=worker;
     worker.OutputDataReceived+=(sender,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
       if(worker!=recognizer)return;
       if(e.Data!=null)VoiceResponse(e.Data);
       else {
         recognizer=null;
         VoiceResponse("error SenseVoice 启动失败，请右键切换 Windows 听写");
       }
     }));
     worker.BeginOutputReadLine();
   }catch(Exception e){Tell("语音引擎启动失败："+e.Message);}
 }
 static void SenseVoice(){
   WarmVoice();
   if(recognizer==null)return;
   try {
     if(!listening){
       prewarmed=false;
       voiceDraft=voiceExpected=input.Text;
       voiceStart=input.SelectionStart;voiceLength=input.SelectionLength;
     }
     var command=listening?"stop":selectedDevice??"";
     var bytes=Encoding.UTF8.GetBytes(command+"\n");
     recognizer.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
     recognizer.StandardInput.BaseStream.Flush();
     if(listening)EndLiveVoice();else BeginLiveVoice();
     Tell(listening?"正在识别…":drive?"正在准备麦克风 · 控制模式可自动打开应用或翻页":"正在准备麦克风 · 指导模式只听写");
     listening=voiceBusy=true;
     mic.Content="\uE71A";
   }catch(Exception e){
     ReleaseRecognizer();
     voiceBusy=false;
     mic.Content="\uE720";
     Tell("录音启动失败："+(String.IsNullOrWhiteSpace(voiceStartupError)?e.Message:voiceStartupError));
   }
 }
 static void InstallQwen(string spec){
   if(qwenInstaller!=null && !qwenInstaller.HasExited){Tell("Qwen3-ASR 模型正在下载中…");return;}
   var dir=AppDomain.CurrentDomain.BaseDirectory;
   var python=Path.GetFullPath(Path.Combine(dir,@"..\.venv\Scripts\python.exe"));
   var start=new System.Diagnostics.ProcessStartInfo(python,"-X utf8 -u voice.py --install "+spec){
     WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,
     RedirectStandardOutput=true,RedirectStandardError=true,
     StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
   };
   try{
     var worker=System.Diagnostics.Process.Start(start);
     qwenInstaller=worker;
     Tell("开始下载 "+spec+"，完成后右键麦克风选择 Qwen3-ASR");
     worker.OutputDataReceived+=(sender,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
       if(worker!=qwenInstaller)return;
       if(e.Data!=null)Tell(e.Data);
       else { qwenInstaller=null; Tell("模型下载结束；如未成功可重新下载"); }
     }));
     worker.ErrorDataReceived+=(sender,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
       if(worker==qwenInstaller && e.Data!=null)Tell("下载错误："+e.Data);
     }));
     worker.BeginOutputReadLine();worker.BeginErrorReadLine();
   }catch(Exception e){Tell("模型下载启动失败："+e.Message);}
 }
 static void VoiceMenu(){
   var menu=new ContextMenu();
   Action<string,string,bool> add=(label,device,remote)=>{
     var item=new MenuItem{Header=label,IsChecked=!useWindows && selectedEngine=="sensevoice" && selectedDevice==device && online==remote};
     item.Click+=(sender,e)=>{
       EndMic();ReleaseRecognizer();EndContProc();
       useWindows=false;
       selectedDevice=device;
       selectedEngine="sensevoice";
       online=remote;
       Tell(label+" · 点击麦克风开始");
     };
     menu.Items.Add(item);
   };
   add("SenseVoice · 系统默认麦克风",null,false);
   var devices=Devices();
   foreach(var device in devices)add("SenseVoice · "+device,device,false);
   foreach(var device in devices)add("在线转写（发送录音） · "+device,device,true);
   var qwenDevice=selectedDevice??"系统默认麦克风";
   Action<string> addQwen=(spec)=>{
     var label=spec.EndsWith("1.7b")?"Qwen3-ASR 1.7B":"Qwen3-ASR 0.6B";
     var item=new MenuItem{Header=label+" · "+qwenDevice,IsChecked=!useWindows && !online && selectedEngine=="qwen3" && selectedModel==spec};
     item.Click+=(sender,e)=>{
       EndMic();ReleaseRecognizer();EndContProc();
       useWindows=false;online=false;
       selectedEngine="qwen3";selectedModel=spec;
       Tell(label+" · 点击麦克风开始");
     };
     menu.Items.Add(item);
   };
   addQwen("qwen3-asr:0.6b");addQwen("qwen3-asr:1.7b");
   var install06=new MenuItem{Header="下载 Qwen3-ASR 0.6B 模型"};
   install06.Click+=(sender,e)=>InstallQwen("qwen3-asr:0.6b");
   menu.Items.Add(install06);
   var install17=new MenuItem{Header="下载 Qwen3-ASR 1.7B 模型"};
   install17.Click+=(sender,e)=>InstallQwen("qwen3-asr:1.7b");
   menu.Items.Add(install17);
   var speak=new MenuItem{Header="朗读回复",IsChecked=speakReplies};
   speak.Click+=(sender,e)=>{speakReplies=!speakReplies;Tell(speakReplies?"已开启朗读回复":"已关闭朗读回复");};
   menu.Items.Add(speak);
   var legacy=new MenuItem{Header="Windows 听写 · 系统默认麦克风",IsChecked=useWindows};
   legacy.Click+=(sender,e)=>{
     EndMic();
     selectedDevice=null;
     online=false;
     useWindows=true;
     Tell("Windows 听写 · 点击麦克风开始");
   };
   menu.Items.Add(legacy);
   var clearMarks=new MenuItem{Header="清除屏幕上的标注与文字"};
   clearMarks.Click+=(s,e)=>{OverlayRenderer.ClearMarks();Tell("已清除屏幕标注");};
   menu.Items.Add(clearMarks);
   var legacyLocal=new MenuItem{Header="传统逐句听写（本机识别后按 Enter 发送）"};
   legacyLocal.Click+=(s,e)=>{
     if(collabActive||collabStarting){Send(new {action="collab-end"});EndCollabLocal(null);}
     PauseContinuousMic(false);EndContProc();
     online=false;useWindows=false;Tell("传统逐句听写：点开始说话，再点结束并识别");LegacyDictate();
   };
   menu.Items.Add(legacyLocal);
   mic.ContextMenu=menu;
   menu.PlacementTarget=mic;
   menu.IsOpen=true;
 }
 static void Dictate(){
   if(useWindows||online){LegacyDictate();return;}
   if(collabActive){if(continuousMic)PauseContinuousMic(true);else StartContinuousMic();return;}
   RequestCollab(true);
 }
 static void LegacyDictate(){
   if(speech!=null){StopListening();return;}
   if(useWindows){Listen();return;}
   if(!online){SenseVoice();return;}
   // First click starts one capture; a second click stops it and enters the
   // transcribe path. Hiding the bar or stopping a task cancels the capture.
   if(voiceBusy){
     if(voiceProc==null || voiceStopRequested) return;
     voiceStopRequested=true;
     mic.Content="\uE720";
     Tell("正在识别刚才的录音…");
     try { if(!voiceProc.HasExited) voiceProc.Kill(); } catch {}
     return;
   }
   int id=++recordingId;
   voiceCancel=false; voiceStopRequested=false;
   try {
     var device=selectedDevice;
     if(String.IsNullOrWhiteSpace(device)){ Tell("找不到麦克风设备，请检查 Windows 录音设备和 ffmpeg。"); return; }
     Tell("正在听（"+device+"）… 再点一次麦克风结束并识别。");
     // Raw 16 kHz mono PCM16 avoids ffmpeg guessing a muxer for pipe:1.
     // The WAV header is built below once the capture size is known.
     var cmd=new System.Diagnostics.ProcessStartInfo("ffmpeg","-hide_banner -loglevel error -f dshow -i \"audio="+device.Replace("\"","")+"\" -t 119 -ac 1 -ar 16000 -c:a pcm_s16le -f s16le pipe:1");
     cmd.RedirectStandardOutput=true;cmd.RedirectStandardError=true;cmd.UseShellExecute=false;cmd.CreateNoWindow=true;
     var proc=System.Diagnostics.Process.Start(cmd);
     voiceProc=proc;
     var bytes=new System.IO.MemoryStream();var copy=new Thread(()=>proc.StandardOutput.BaseStream.CopyTo(bytes));copy.IsBackground=true;copy.Start();
     voiceBusy=true;mic.Content="\uE71A";
     var worker=new Thread(()=>{
       var err=proc.StandardError.ReadToEnd();proc.WaitForExit(130000);copy.Join(3000);
       if(!proc.HasExited)proc.Kill();
       var audio=bytes.ToArray();w.Dispatcher.BeginInvoke(new Action(()=>{
         if(id!=recordingId)return;
         if(voiceCancel){ voiceBusy=false;voiceProc=null;mic.Content="\uE720";Tell("");return; }
         if(audio.Length<2000){ voiceBusy=false;voiceProc=null;mic.Content="\uE720";Tell("录音没有采集到声音："+(err.Trim().Length>0?err.Trim():"麦克风不可用或 ffmpeg 未安装") );return;}
         voiceProc=null;Tell("正在识别语音…");
         var wav=new System.IO.MemoryStream();var bw=new BinaryWriter(wav);
         bw.Write(Encoding.ASCII.GetBytes("RIFF"));bw.Write(36+audio.Length);bw.Write(Encoding.ASCII.GetBytes("WAVEfmt "));
         bw.Write(16);bw.Write((short)1);bw.Write((short)1);bw.Write(16000);bw.Write(32000);bw.Write((short)2);bw.Write((short)16);
         bw.Write(Encoding.ASCII.GetBytes("data"));bw.Write(audio.Length);bw.Write(audio);bw.Flush();
         if(!online){
           voiceBusy=false;
           wav.Position=0;
           Listen(wav);
           return;
         }
         var b64=Convert.ToBase64String(wav.ToArray());
         var net=new Thread(()=>{
           try {
             var body=js.Serialize(new {action="transcribe",audio=b64,mediaType="audio/wav",language="zh"});
             var req=(System.Net.HttpWebRequest)System.Net.WebRequest.Create("http://127.0.0.1:"+VoiceHostPort()+"/api/dsh-freefall/control");
             req.Method="POST";req.ContentType="application/json";req.Timeout=60000;
            req.Headers.Add("X-Freefall-Voice-Token",Environment.GetEnvironmentVariable("FREEFALL_DSH_VOICE_TOKEN")??"");
             using(var sw=new StreamWriter(req.GetRequestStream()))sw.Write(body);
             string text;using(var resp=req.GetResponse())using(var sr=new StreamReader(resp.GetResponseStream()))text=sr.ReadToEnd();
             var obj=js.Deserialize<Dictionary<string,object>>(text);
             var result=obj!=null&&obj.ContainsKey("text")?obj["text"] as string:"";
             w.Dispatcher.BeginInvoke(new Action(()=>{
               if(id!=recordingId)return;
               voiceBusy=false;
               mic.Content="\uE720";
               if(!running)InsertVoice(result);
             }));
           } catch(Exception e){
             w.Dispatcher.BeginInvoke(new Action(()=>{
               if(id!=recordingId)return;
               voiceBusy=false;
               mic.Content="\uE720";
               Tell("在线识别失败："+e.Message+"。右键麦克风可切回本机听写。");
             }));
           }
         });net.IsBackground=true;net.Start();
       }));
       });
       var workerStart=worker;
       workerStart.IsBackground=true;workerStart.Start();
   } catch(Exception e) { voiceBusy=false;voiceProc=null;mic.Content="\uE720";Tell("录音启动失败："+e.Message+"（需要 ffmpeg 和 Windows 麦克风权限）"); }
 } static void Hide(){
   if(collabActive||collabStarting)Send(new {action="collab-end"});
   EndCollabLocal(null);
   EndMic();Tell("");guideConsent=null;localDrive=false;mode.Content=drive?"控制 ⇄":"指导 ⇄";
   try { if(voiceReader!=null)voiceReader.SpeakAsyncCancelAll(); } catch {}
   ReleaseRecognizer();
   w.Hide();
 }
 static void Show(){
   if(!w.IsVisible){
     previous=GetForegroundWindow();
     w.Top=SystemParameters.WorkArea.Top;
     w.Left=SystemParameters.WorkArea.Left+(SystemParameters.WorkArea.Width-w.Width)/2;
     w.Show();
   }
   w.Activate();SetForegroundWindow(hwnd);input.Focus();input.CaretIndex=input.Text.Length;
 }
 static void Refresh(){
   bool taskBusy=running||pending,sessionOn=collabActive||collabStarting;
   SetWindowDisplayAffinity(hwnd,taskBusy?0x11u:0u);
   Visible("Stop",taskBusy);
   if(sessionOn){
     Visible("Mode",true);Visible("Go",true);Visible("Mic",true);Visible("Prompt",true);Visible("Dismiss",true);
     mode.IsEnabled=!taskBusy;
   }else{
     mode.IsEnabled=true;
     foreach(var name in new[]{"Mode","Go","Mic","Prompt","Dismiss"})Visible(name,!taskBusy);
   }
   var liveBtn=Find<Button>("Live");
   Visible("Live",!taskBusy||sessionOn);
   liveBtn.Content=sessionOn?"协作中":"实时";
   BrushApply(liveBtn,sessionOn?"#2A7B6C":"#244B45");
   string shortMic=activeMicName.Length>0?(activeMicName.Split('(')[0].Trim()):"";
   hint.Text=sessionOn?(continuousMic?("实时聆听中"+(shortMic.Length>0?" · "+shortMic:"")+" · 直接说话或打字"):"实时协作已开启 · 打字或点麦克风")
     :(taskBusy?(pending?"准备中…":"正在处理屏幕任务…"):"想在屏幕上做什么？");
   Visible("Hint",input.Text.Length==0);
   BrushApply(mic,continuousMic?"#235B4D":"Transparent");
   mic.Foreground=continuousMic?Brushes.LightGreen:new SolidColorBrush((Color)ColorConverter.ConvertFromString("#E5E9F5"));
   mic.ToolTip=continuousMic?"实时聆听中 · 点击暂停麦克风（会话保留，可打字）":"开启实时语音协作（说完自动执行，无需发送）";
   double targetW=sessionOn?660:(taskBusy?312:586);
   double delta=w.Width-targetW;
   w.Width=targetW;
   w.Left=Math.Max(0,Math.Min(w.Left+delta/2,SystemParameters.WorkArea.Width-w.Width));
 }
 static void Submit(){
   if(confirmingCollab){ConfirmCollab();return;}
   if(collabActive||collabStarting){
     if(String.IsNullOrWhiteSpace(input.Text)){Tell(continuousMic?"直接说话即可，不用按发送键":"在上方打字按 Enter，或点麦克风说话");return;}
     var typedText=input.Text.Trim();input.Clear();
     Send(new {action="collab-typed",text=typedText,drive=drive});
     Tell("已发给当前会话："+typedText);input.Focus();return;
   }
   if(speech!=null||voiceBusy){Dictate();return;}
   if(running||pending||String.IsNullOrWhiteSpace(input.Text)||destination==null)return;
   EndMic();
   // Send bar typing to our persistent real-time collaboration session rather
   // than the legacy one-shot 10-turn runner.
   pendingCollabDraft=input.Text.Trim();input.Clear();
   RequestCollab(true);
 }
 static void Start(){
   if(!confirming)return;
   if(!drive && (guideConsent!=destination || DateTime.UtcNow>=guideUntil)){
     guideConsent=destination;guideUntil=DateTime.UtcNow.AddMinutes(5);
   }
   localDrive=drive;Tell("");left=w.Left;pending=true;Refresh();
   if(previous!=IntPtr.Zero)SetForegroundWindow(previous);
   Send(new {action="run",mode=drive?"drive":"guide",text=input.Text,voiceId=lastVoiceId,consent=true,drive=drive,destination=destination});
   lastVoiceId=0;
 }
 static void Stop(){Send(new {action="stop"});}
 public class State { public int id{get;set;} public string mode{get;set;} public string destination{get;set;} public string model{get;set;} public string result{get;set;} public string state{get;set;} public string action{get;set;} public string draft{get;set;} public bool voice{get;set;} public bool retry{get;set;} public bool collab{get;set;} public bool taskBusy{get;set;} public bool speak{get;set;} public Dictionary<string,object> overlay{get;set;} }
 static double left;
 static void Receive(string line){
   var s=js.Deserialize<State>(line);
   if(s.action=="overlay"){
     if(s.overlay!=null)OverlayRenderer.Apply(s.overlay);
     return;
   }
   if(s.action=="reply"){
     Tell(s.result??"");if(s.speak)Speak(s.result??"");Refresh();return;
   }
   if(s.action=="notice"){
     Tell(s.result??"");Refresh();return;
   }
   if(s.action=="mic-off"){
     PauseContinuousMic(false);Tell(s.result??"");Refresh();return;
   }
   if(s.action=="collab-ended"||s.action=="collab-error"){
     if(s.action=="collab-error"&&collabActive&&!collabStarting){Tell("提示："+(s.result??""));return;}
     EndCollabLocal(s.result??"");if(s.action=="collab-error"){Tell("实时协作启动失败："+(s.result??""));}return;
   }
   if(destination!=s.destination){guideConsent=null;collabConsentKey=null;}
   if(destination!=s.destination&&confirming&&!confirmingCollab)Tell("模型已变更，请重新确认。");
   if(s.destination!=null)destination=s.destination;if(s.model!=null)model=s.model;
   if(s.action=="collab-started"){
     collabStarting=false;collabActive=true;running=false;pending=false;localDrive=drive;
     Tell("");Refresh();
     if(collabWantMic||continuousMic)StartContinuousMic();
     if(pendingCollabDraft.Length>0){var dt=pendingCollabDraft;pendingCollabDraft="";Send(new {action="collab-typed",text=dt,drive=drive});}
     if(s.id!=0)Send(new {action="shown",id=s.id,visible=w.IsVisible,active=w.IsActive,focused=input.IsKeyboardFocused});
     return;
   }
   if(s.collab||s.action=="collab-state"){
     bool wasBusy=running||pending;
     collabActive=true;collabStarting=false;
     running=s.taskBusy||(s.state=="执行中");pending=false;
     localDrive=drive;DisplayEdge(false);
     if(running&&!wasBusy){} // keep mic and input alive while agent works
     Refresh();
     if(s.action!="collab-state"&&s.id!=0)Send(new {action="shown",id=s.id,visible=w.IsVisible,active=w.IsActive,focused=input.IsKeyboardFocused});
     return;
   }
   if(s.action=="live"){
     if(activeVoiceId!=0){liveNotice=s.result;Tell(liveNotice??"");}
     return;
   }
   bool was=running||pending;
   running=s.state!="空闲";pending=false;
   if(!running && was){localDrive=false;drive=true;mode.Content="控制 ⇄";}
   DisplayEdge((s.state=="执行中" || s.state=="对话控制中") && (s.mode==null?localDrive:s.mode=="drive"));
   if(running&&!was){EndMic();Tell("");left=w.Left;}
   if(!running&&was){w.Left=left;Tell(s.result??"");if(!String.IsNullOrEmpty(s.result))input.SelectAll();}
   Refresh();
   if(s.action=="toggle")s.action=w.IsVisible&&!running?"hide":"show";
   if(s.action=="hide"&&!running)Hide();
   if(s.action=="show"){
     Show();
     if(!running&&s.draft!=null){input.Text=s.draft;input.CaretIndex=input.Text.Length;}
     if(!running&&s.voice)Dictate();
   }
   if(s.action=="result"){
     if(collabStarting){collabStarting=false;Refresh();}
     if(!running && was && !s.retry && s.result!="已停止")input.Clear();
     Tell(s.result);
     Speak(s.result);
   }
   if(s.id!=0)Send(new {action="shown",id=s.id,visible=w.IsVisible,active=w.IsActive,focused=input.IsKeyboardFocused});
 }
 static IntPtr Hook(IntPtr handle,int msg,IntPtr wp,IntPtr lp,ref bool handled){
   if(msg==0x312){
     handled=true;
     if(w.IsVisible&&!collabActive&&!running&&!pending)Hide();
     else if(w.IsVisible&&collabActive){PauseContinuousMic(true);Hide();}
     else{
       bool wasHidden=!w.IsVisible;Show();
       if(!useWindows&&!online&&(wasHidden||!collabActive))RequestCollab(true);
     }
   }
   return IntPtr.Zero;
 }
 [STAThread] static void Main(string[] args){
   if(args.Length>0 && args[0]=="--live-action"){Environment.ExitCode=LiveAction.Run(args);return;}
   if(args.Length>0 && args[0]=="--overlay-demo"){
     SetProcessDpiAwarenessContext(new IntPtr(-4));
     var demoApp=new Application{ShutdownMode=ShutdownMode.OnExplicitShutdown};
     OverlayRenderer.Apply(js.Deserialize<Dictionary<string,object>>("{\"op\":\"box\",\"id\":\"b1\",\"x\":420,\"y\":260,\"w\":360,\"h\":130,\"color\":\"#38BDF8\",\"text\":\"图层蒙版面板\"}"));
     OverlayRenderer.Apply(js.Deserialize<Dictionary<string,object>>("{\"op\":\"caption\",\"id\":\"c1\",\"text\":\"先选中图层，再点下方的蒙版按钮\",\"x\":600,\"y\":325,\"w\":360,\"h\":130,\"ttl\":15000}"));
     OverlayRenderer.Apply(js.Deserialize<Dictionary<string,object>>("{\"op\":\"caption\",\"id\":\"c2\",\"text\":\"点这里新建图层蒙版\",\"x\":2340,\"y\":900,\"ttl\":15000}"));
     OverlayRenderer.Apply(js.Deserialize<Dictionary<string,object>>("{\"op\":\"caption\",\"id\":\"c3\",\"text\":\"黑色隐藏、白色显示，用画笔涂抹就能微调\"}"));
     var timer=new DispatcherTimer{Interval=TimeSpan.FromSeconds(15)};timer.Tick+=(s,e)=>{timer.Stop();demoApp.Shutdown();};timer.Start();
     demoApp.Run();return;
   }
   Console.SetIn(new StreamReader(Console.OpenStandardInput(),Encoding.UTF8));Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true});
   try{SetProcessDpiAwarenessContext(new IntPtr(-4));}catch{}
   var app=new Application{ShutdownMode=ShutdownMode.OnExplicitShutdown};
   using(var stream=File.OpenRead(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Bar.xaml"))) w=(Window)XamlReader.Load(stream);
   w.Top=SystemParameters.WorkArea.Top;left=w.Left=(SystemParameters.WorkArea.Width-w.Width)/2;
   input=Find<TextBox>("Prompt");hint=Find<TextBlock>("Hint");message=Find<TextBlock>("Message");
   mode=Find<Button>("Mode");mic=Find<Button>("Mic");
   hwnd=new WindowInteropHelper(w).EnsureHandle();
   HwndSource.FromHwnd(hwnd).AddHook(Hook);

   bool hotkey=RegisterHotKey(hwnd,1,0x4003,0x20);
   string hotkeyName="Ctrl + Alt + Space";
   if(!hotkey){hotkey=RegisterHotKey(hwnd,2,0x4006,0x20);hotkeyName="Ctrl + Shift + Space";}
   Find<Grid>("Grip").ToolTip="拖动悬浮条 · 呼出快捷键 "+hotkeyName;
   Send(new {action="ready",hotkey=hotkey,hotkeyText=hotkey?hotkeyName:""});
   w.IsVisibleChanged+=(s,e)=>Send(new {action="visibility",visible=w.IsVisible});
   w.Closing+=(s,e)=>{if(!closing){e.Cancel=true;if(!running&&!pending)Hide();}};
   Find<Grid>("Grip").MouseLeftButtonDown+=(s,e)=>{w.DragMove();if(!running)left=w.Left;};
   input.TextChanged+=(s,e)=>{Visible("Hint",input.Text.Length==0);if(speech==null&&!running&&!collabActive)Tell("");};
   input.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Return){e.Handled=true;if(confirmingCollab)ConfirmCollab();else if(!confirming)Submit();else if(!e.IsRepeat)Start();}};
   w.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Escape){e.Handled=true;if(running||pending){if(collabActive){Send(new {action="collab-task-stop"});}else Stop();}else if(confirming||confirmingCollab){confirmingCollab=false;Tell("");input.Focus();}else Hide();}};
   selectedDevice=Environment.GetEnvironmentVariable("FREEFALL_AUDIO_DEVICE");
   if(String.IsNullOrWhiteSpace(selectedDevice))selectedDevice=null;
   limit.Tick+=(s,e)=>StopListening();
   mic.ToolTip="SenseVoice / Qwen3-ASR 中文听写 · 右键选择麦克风和转写方式";
   mic.PreviewMouseRightButtonUp+=(s,e)=>{e.Handled=true;VoiceMenu();};
   mic.Click+=(s,e)=>Dictate();
   Find<Button>("Live").Click+=(s,e)=>{
     if(collabActive||collabStarting){Send(new {action="collab-end"});EndCollabLocal("已结束实时协作");}
     else RequestCollab(true);
   };
   mode.Click+=(s,e)=>{
     if(collabActive||collabStarting){Send(new {action="collab-end"});EndCollabLocal(null);}
     EndLiveVoice();guideConsent=null;drive=!drive;mode.Content=drive?"控制 ⇄":"指导 ⇄";Tell("");input.Focus();
   };
   mode.Content="控制 ⇄";
   mode.ToolTip="实时协作中可切换：控制模式操作键鼠；指导模式只用屏幕文字和圈画教学。";
   Find<Button>("Go").Click+=(s,e)=>Submit();
   Find<Button>("Cancel").Click+=(s,e)=>{if(confirmingCollab){confirmingCollab=false;Tell("");}else Tell("");input.Focus();};
   Find<Button>("Accept").Click+=(s,e)=>{if(confirmingCollab)ConfirmCollab();else Start();};
   Find<Button>("Dismiss").Click+=(s,e)=>Hide();
   Find<Button>("Stop").Click+=(s,e)=>{if(collabActive){Send(new {action="collab-task-stop"});Tell("已停下当前操作，继续听你说…");}else Stop();};
   foregroundTimer=new DispatcherTimer{Interval=TimeSpan.FromSeconds(1.2)};
   foregroundTimer.Tick+=(s,e)=>{
     if(!collabActive)return;
     var fg=GetForegroundWindow();uint fpid;
     if(fg!=IntPtr.Zero&&fg!=hwnd){GetWindowThreadProcessId(fg,out fpid);if(fpid!=System.Diagnostics.Process.GetCurrentProcess().Id)previous=fg;}
   };
   foregroundTimer.Start();
   new Thread(()=>{
    string line;
    while((line=Console.ReadLine())!=null){string data=line;w.Dispatcher.BeginInvoke(new Action(()=>Receive(data)));}
    w.Dispatcher.BeginInvoke(new Action(()=>{closing=true;DisplayEdge(false);EndContProc();OverlayRenderer.Reset();EndMic();try{if(voiceReader!=null){voiceReader.SpeakAsyncCancelAll();voiceReader.Dispose();voiceReader=null;}}catch{}ReleaseRecognizer();app.Shutdown();}));
   }){IsBackground=true}.Start();
   app.Run();
 }
 static bool closing;
 static bool collabActive, collabStarting, confirmingCollab, continuousMic, contWantStart, collabWantMic;
 static string collabConsentKey, activeMicName="", pendingCollabDraft="";
 static DateTime collabConsentUntil;
 static System.Diagnostics.Process contProc;
 static bool contReady;
 static int lastMicLevel;
 static DispatcherTimer foregroundTimer;

 static void BrushApply(System.Windows.Controls.Control ctrl,string hex){
   try{ctrl.Background=new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));}catch{}
 }

 static void EndContProc(){
   contWantStart=false;contReady=false;continuousMic=false;
   var p=contProc;contProc=null;
   if(p!=null){
     try{if(!p.HasExited){p.StandardInput.Write("quit\n");p.StandardInput.Flush();if(!p.WaitForExit(400))p.Kill();}}catch{}
     try{p.Dispose();}catch{}
   }
 }

 static void WriteCont(string line){
   try{
     if(contProc==null||contProc.HasExited)return;
     var bytes=Encoding.UTF8.GetBytes(line+"\n");
     contProc.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
     contProc.StandardInput.BaseStream.Flush();
   }catch{}
 }

 static void EnsureContProc(){
   if(contProc!=null&&!contProc.HasExited)return;
   EndContProc();
   contReady=false;
   var dir=AppDomain.CurrentDomain.BaseDirectory;
   var python=Path.GetFullPath(Path.Combine(dir,@"..\.venv\Scripts\python.exe"));
   var args="-X utf8 -u voice.py --continuous";
   if(selectedEngine=="qwen3")args+=" --engine qwen3 --model "+selectedModel;
   var start=new System.Diagnostics.ProcessStartInfo(python,args){
     WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,
     RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
     StandardOutputEncoding=Encoding.UTF8
   };
   try{start.EnvironmentVariables.Remove("PYTHONPATH");start.EnvironmentVariables.Remove("NODE_OPTIONS");}catch{}
   try{
     var worker=System.Diagnostics.Process.Start(start);
     contProc=worker;
     worker.EnableRaisingEvents=true;
     worker.OutputDataReceived+=(sender,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
       if(worker!=contProc||e.Data==null)return;
       ContVoiceLine(e.Data);
     }));
     worker.ErrorDataReceived+=delegate{};
     worker.Exited+=(sender,e)=>w.Dispatcher.BeginInvoke(new Action(()=>{
       if(worker!=contProc)return;
       contReady=false;continuousMic=false;contProc=null;
       if(!closing)Tell("语音引擎已退出，点麦克风可重新启动。");
       Refresh();
     }));
     worker.BeginOutputReadLine();
   }catch(Exception ex){contProc=null;Tell("无法启动连续语音引擎："+ex.Message);}
 }

 static void ContVoiceLine(string line){
   if(!String.IsNullOrEmpty(line)){
     if(line.StartsWith("mic-device ")){
       activeMicName=line.Substring(11).Trim();
       Refresh();
       return;
     }
     if(line.StartsWith("level ")){
       int lv;if(int.TryParse(line.Substring(6),out lv))lastMicLevel=lv;
       if(continuousMic&&collabActive&&input.Text.Length==0){
         int bars=Math.Min(10,Math.Max(0,lastMicLevel));
         string shortMic=activeMicName.Length>0?(activeMicName.Split('(')[0].Trim()):"";
         hint.Text="实时聆听中"+(shortMic.Length>0?" · "+shortMic:"")+"  "+new string('▮',bars)+new string('·',10-bars)+"  · 直接说话或打字";
       }
       return;
     }
     if(line=="ready"){
       contReady=true;
       if(contWantStart||collabActive&&collabWantMic){contWantStart=false;StartContinuousMic();}
       return;
     }
     if(line.StartsWith("partial ")){
       int sp=line.IndexOf(' ',8);
       if(sp<0)return;
       int id;if(!int.TryParse(line.Substring(8,sp-8),out id))return;
       string text=line.Substring(sp+1).Trim();
       if(!collabActive||!continuousMic||text.Length==0||ttsPausedMic)return;
       int uid;if(!segMap.TryGetValue(id,out uid)){uid=++collabUtterSeq;segMap[id]=uid;}
       Tell("正在听："+text);
       SendPartial("voice-partial",uid,text);
       return;
     }
     if(line.StartsWith("utterance ")){
       int sp=line.IndexOf(' ',10);
       if(sp<0)return;
       int id;if(!int.TryParse(line.Substring(10,sp-10),out id))return;
       string text=line.Substring(sp+1).Trim();
       if(!collabActive||text.Length==0||ttsPausedMic)return;
       int uid;if(!segMap.TryGetValue(id,out uid)){uid=++collabUtterSeq;segMap[id]=uid;}
       Tell("已听清："+text+"（继续听你说…）");
       SendPartial("voice-final",uid,text);
       return;
     }
     if(line=="mic-stopped"){
       continuousMic=false;contWantStart=false;mic.Content="\uE720";
       if(collabActive)hint.Text="麦克风已暂停 · 点麦克风继续说话，或直接打字";
       Refresh();return;
     }
     if(line.StartsWith("error ")){
       continuousMic=false;contWantStart=false;mic.Content="\uE720";
       Tell(line.Substring(6)+"。右键麦克风可切换设备或引擎。");
       Refresh();return;
     }
   }
 }

 static void SendPartial(string kind,int id,string text){
   uint pid=0;if(previous!=IntPtr.Zero)GetWindowThreadProcessId(previous,out pid);
   Send(new {action=kind,id=id,text=text,continuous=true,drive=drive,
     window=previous.ToInt64().ToString(),pid=pid.ToString(),bar=hwnd.ToInt64().ToString()});
 }

 static void StartContinuousMic(){
   if(!collabActive)return;
   if(useWindows||online){Tell("当前选择的是在线/Windows 听写，请右键麦克风选回本机 SenseVoice 使用实时连续语音。");return;}
   collabWantMic=true;
   StartContinuousMicInternal();
 }
 static void StartContinuousMicInternal(){
   if(continuousMic||!collabActive)return;
   contWantStart=true;
   EnsureContProc();
   if(contProc==null)return;
   if(!contReady){Tell("正在加载本机语音模型，马上就能直接说话…");return;}
   contWantStart=false;continuousMic=true;segMap.Clear();
   mic.Content="\uE71A";
   WriteCont(selectedDevice??"");
   Tell("");
   Refresh();
 }

 static void PauseContinuousMic(bool announce){
   contWantStart=false;collabWantMic=false;continuousMic=false;
   if(contProc!=null&&!contProc.HasExited)WriteCont("pause");
   mic.Content="\uE720";
   if(announce)Tell("麦克风已暂停 · 实时协作会话保留，可直接打字或点麦克风继续");
   Refresh();
 }


 static void ConfirmCollab(){
   confirmingCollab=false;confirming=false;
   collabConsentKey=destination+"|"+(drive?"drive":"guide");
   collabConsentUntil=DateTime.UtcNow.AddMinutes(30);
   BeginCollab();
 }

 static void RequestCollab(bool withMic){
   collabWantMic=withMic;
   if(collabActive){
     if(withMic&&!continuousMic)StartContinuousMic();
     return;
   }
   string key=(destination??"")+"|"+(drive?"drive":"guide");
   if(collabConsentKey==key&&DateTime.UtcNow<collabConsentUntil){BeginCollab();return;}
   confirmingCollab=true;confirming=false;
   Tell("开启实时语音协作（无需按发送键）\n"+
     "· 持续收音，模型在你说完前判断意图并开始做第一步；说一句就能接着做\n"+
     "· 随时打字按 Enter 补充，语音和文字在同一会话混用\n"+
     "· 可直接说：清除标注 / 把背景改成深蓝 / 把文字改成黄色 / 字体大一点 / 停止\n"+
     "· 删除、发送、付款等高风险指令会先请你口头说“确认执行”\n\n"+
     "共享范围：全屏画面发送至 "+(model??"当前模型")+"\n"+
     (drive?"模式：控制模式（会操作真实键鼠；说“停止”或双击 Esc 停下当前操作）":"模式：指导模式（不动键鼠，只用屏幕文字、圈画和箭头教你）"),true);
   Find<Button>("Accept").Content="确认并开启";
 }

 static void BeginCollab(){
   if(collabStarting||collabActive)return;
   if(destination==null){Tell("模型配置尚未就绪，请稍候再试。");return;}
   collabStarting=true;
   Tell("正在连接模型并启动实时协作会话…");
   Refresh();
   Send(new {action="collab-start",mode=drive?"drive":"guide",consent=true,destination=destination});
 }

 static void EndCollabLocal(string reason){
   PauseContinuousMic(false);
   collabActive=false;collabStarting=false;confirmingCollab=false;collabWantMic=false;pendingCollabDraft="";
   if(reason!=null)Tell(reason);
   Refresh();
 }
}

