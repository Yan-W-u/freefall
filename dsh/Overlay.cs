using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Shapes;
using System.Windows.Threading;

// Click-through, capture-excluded full-screen overlay for model annotations and
// screen text replies. Input coordinates from Node are physical screen pixels;
// WPF PointFromScreen converts them to local device-independent units.
static class OverlayRenderer {
 [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int n);
 [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int n,int style);
 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
 [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h,uint flags);
 [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);

 static Window window;
 static Canvas layer;
 static readonly List<Mark> marks=new List<Mark>();
 static DispatcherTimer timer;
 static int seq;
 static string styleBg="#E6192233",styleFg="#F8FAFC",styleAccent="#38BDF8";
 static double styleFont=20;
 static int virtualX,virtualY,virtualW,virtualH;

 class Mark {
   public string Key;
   public DateTime Until;
   public UIElement View;
   public Dictionary<string,object> Spec;
 }

 static Dictionary<string,object> AsMap(object o){return o as Dictionary<string,object>;}
 static IEnumerable AsList(object o){return o as IEnumerable;}

 static double Num(Dictionary<string,object> m,string k,double fallback=0){
   if(m==null||!m.ContainsKey(k)||m[k]==null)return fallback;
   try{return Convert.ToDouble(m[k]);}catch{return fallback;}
 }
 static string Str(Dictionary<string,object> m,string k,string fallback=""){
   if(m==null||!m.ContainsKey(k)||m[k]==null)return fallback;
   return Convert.ToString(m[k])??fallback;
 }
 static bool Bool(Dictionary<string,object> m,string k){
   if(m==null||!m.ContainsKey(k)||m[k]==null)return false;
   if(m[k] is bool)return (bool)m[k];
   return Str(m,k).ToLowerInvariant()=="true";
 }

 static Color ParseColor(string s,Color fallback){
   if(String.IsNullOrWhiteSpace(s))return fallback;
   try{return (Color)ColorConverter.ConvertFromString(s);}catch{return fallback;}
 }
 static SolidColorBrush Brush(string s,Color fallback){
   var b=new SolidColorBrush(ParseColor(s,fallback));b.Freeze();return b;
 }
 static Brush WithAlpha(Brush baseBrush,double opacity){
   var sb=baseBrush as SolidColorBrush;
   if(sb==null)return baseBrush;
   var c=sb.Color;c.A=(byte)Math.Max(0,Math.Min(255,opacity*255));
   var nb=new SolidColorBrush(c);nb.Freeze();return nb;
 }

 static void EnsureWindow(){
   if(window!=null)return;
   layer=new Canvas{Background=Brushes.Transparent,IsHitTestVisible=false};
   var root=new Grid{IsHitTestVisible=false};root.Children.Add(layer);
   window=new Window{
     WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,AllowsTransparency=true,
     Background=Brushes.Transparent,Topmost=true,ShowActivated=false,ShowInTaskbar=false,
     Focusable=false,IsHitTestVisible=false,Content=root,Left=0,Top=0,Width=1,Height=1,
     Title="Freefall Overlay"
   };
   window.SourceInitialized+=delegate{
     var h=new WindowInteropHelper(window).Handle;
     SetWindowLong(h,-20,GetWindowLong(h,-20)|0x20|0x80|0x8000000);
     if(Environment.GetEnvironmentVariable("FREEFALL_OVERLAY_CAPTURE_SHOT")!="1")SetWindowDisplayAffinity(h,0x11); // excluded from model screenshots
     PositionWindow(h);
   };
   window.Closed+=delegate{if(timer!=null){timer.Stop();timer=null;}window=null;layer=null;marks.Clear();};
   window.Show();
   if(timer==null){timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(500)};timer.Tick+=delegate{Expire();};timer.Start();}
 }
 static void PositionWindow(IntPtr h){
   virtualX=GetSystemMetrics(76);virtualY=GetSystemMetrics(77);
   virtualW=GetSystemMetrics(78);virtualH=GetSystemMetrics(79);
   if(virtualW<=0||virtualH<=0){virtualX=0;virtualY=0;virtualW=(int)SystemParameters.VirtualScreenWidth;virtualH=(int)SystemParameters.VirtualScreenHeight;}
   SetWindowPos(h,new IntPtr(-1),virtualX,virtualY,virtualW,virtualH,0x10);
   window.UpdateLayout();
 }

 static Point Pt(double sx,double sy){return layer.PointFromScreen(new Point(sx,sy));}
 static void Place(UIElement el,double lx,double ly){Canvas.SetLeft(el,lx);Canvas.SetTop(el,ly);layer.Children.Add(el);}

 static Border MakeBadge(string text,Brush bg,Brush fg,double fontSize,bool bold){
   var tb=new TextBlock{Text=text,Foreground=fg,FontFamily=new FontFamily("Microsoft YaHei UI"),
     FontSize=Math.Max(11,fontSize),TextWrapping=TextWrapping.Wrap,MaxWidth=460,FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal};
   var b=new Border{Background=bg,CornerRadius=new CornerRadius(9),Padding=new Thickness(11,6,11,6),Child=tb,
     BorderBrush=WithAlpha(fg,0.18),BorderThickness=new Thickness(1),
     Effect=new DropShadowEffect{BlurRadius=14,ShadowDepth=2,Opacity=0.35}};
   return b;
 }

 static double ClampD(double v,double lo,double hi){return hi<lo?lo:Math.Max(lo,Math.Min(hi,v));}
 static bool Overlaps(double x,double y,double w,double h,double ox,double oy,double ow,double oh){
   return x<ox+ow&&x+w>ox&&y<oy+oh&&y+h>oy;
 }

 static void DrawCaption(Dictionary<string,object> spec,string defaultKey){
   string text=Str(spec,"text",Str(spec,"label",""));
   if(text.Length==0)return;
   string key=Str(spec,"id","");if(key.Length==0)key=defaultKey;
   double fs=Math.Max(14,Math.Min(44,Num(spec,"fontSize",styleFont)));
   string fg=Str(spec,"fg",styleFg),bg=Str(spec,"bg",styleBg),inkColor=Str(spec,"color",styleAccent);
   var border=new Border{
     Background=Brush(bg,Colors.Black),CornerRadius=new CornerRadius(12),Padding=new Thickness(14,9,14,9),
     BorderBrush=WithAlpha(Brush(inkColor,Colors.DeepSkyBlue),0.6),BorderThickness=new Thickness(1.5),
     MaxWidth=560,
     Effect=new DropShadowEffect{BlurRadius=20,ShadowDepth=3,Opacity=0.4},
     Child=new TextBlock{Text=text,Foreground=Brush(fg,Colors.White),FontFamily=new FontFamily("Microsoft YaHei UI"),
       FontSize=fs,FontWeight=FontWeights.Medium,LineHeight=fs*1.38,TextWrapping=TextWrapping.Wrap}
   };
   border.Measure(new Size(560,420));
   double bw=border.DesiredSize.Width,bh=border.DesiredSize.Height;
   double W=layer.ActualWidth,H=layer.ActualHeight;
   if(W<100)W=virtualW>0?virtualW:1920;if(H<100)H=virtualH>0?virtualH:1080;

   bool hasAnchor=spec.ContainsKey("x")&&spec["x"]!=null&&spec.ContainsKey("y")&&spec["y"]!=null;
   double bx=0,by=0,tcx=0,tcy=0;
   if(hasAnchor){
     var p=Pt(Num(spec,"x"),Num(spec,"y"));
     double kx=(Pt(100,0).X-Pt(0,0).X)/100.0;if(kx<=0.01||double.IsNaN(kx))kx=1;
     double aw=Math.Max(0,Num(spec,"w",0))*kx,ah=Math.Max(0,Num(spec,"h",0))*kx;
     tcx=p.X+aw/2;tcy=p.Y+ah/2;
     double tX=p.X-10,tY=p.Y-10,tW=aw+20,tH=ah+20;
     double[,] cands=new double[,]{
       {p.X+aw+28, tcy-bh/2},
       {tcx-bw/2, p.Y+ah+28},
       {p.X-bw-28, tcy-bh/2},
       {tcx-bw/2, p.Y-bh-28}
     };
     double bestScore=double.MaxValue;
     for(int i=0;i<4;i++){
       double cx0=cands[i,0],cy0=cands[i,1];
       double clx=ClampD(cx0,12,W-bw-12),cly=ClampD(cy0,12,H-bh-12);
       double pen=Math.Abs(clx-cx0)+Math.Abs(cly-cy0);
       if(Overlaps(clx,cly,bw,bh,tX,tY,tW,tH))pen+=600;
       foreach(var m in marks){
         if(m.Spec==null)continue;
         string mop=Str(m.Spec,"op");
         if(mop!="caption"&&mop!="answer")continue;
         double mx0=Canvas.GetLeft(m.View),my0=Canvas.GetTop(m.View);
         if(!double.IsNaN(mx0)&&!double.IsNaN(my0)&&Overlaps(clx,cly,bw,bh,mx0,my0,bw,bh))pen+=180;
       }
       if(Overlaps(clx,cly,bw,bh,W/2-340,0,680,112))pen+=250;
       if(pen<bestScore){bestScore=pen;bx=clx;by=cly;}
     }
   }else{
     bx=Math.Max(12,(W-bw)/2);by=Math.Max(12,H-bh-136);
   }

   var group=new Canvas{IsHitTestVisible=false};
   if(hasAnchor){
     double dx=tcx-(bx+bw/2),dy=tcy-(by+bh/2);
     if(Math.Abs(dx)>1||Math.Abs(dy)>1){
       double s=1.0/Math.Max(Math.Abs(dx)/(bw/2),Math.Abs(dy)/(bh/2));
       double px=bx+bw/2+dx*s-bx,py=by+bh/2+dy*s-by;
       // Connect caption edge to the nearest edge of the target rect (never across its text).
       var p0=Pt(Num(spec,"x"),Num(spec,"y"));
       double kx0=(Pt(100,0).X-Pt(0,0).X)/100.0;if(kx0<=0.01||double.IsNaN(kx0))kx0=1;
       double aw0=Math.Max(0,Num(spec,"w",0))*kx0,ah0=Math.Max(0,Num(spec,"h",0))*kx0;
       double ex=ClampD(bx+bw/2,p0.X,p0.X+aw0),ey=ClampD(by+bh/2,p0.Y,p0.Y+ah0);
       if(Overlaps(bx+bw/2,by+bh/2,1,1,p0.X,p0.Y,aw0,ah0)){ex=tcx;ey=tcy;}
       var ln=new Line{X1=px,Y1=py,X2=ex-bx,Y2=ey-by,
         Stroke=WithAlpha(Brush(inkColor,Colors.DeepSkyBlue),0.85),StrokeThickness=2};
       group.Children.Add(ln);
     }
   }
   Canvas.SetLeft(border,0);Canvas.SetTop(border,0);group.Children.Add(border);
   if(!spec.ContainsKey("ttl")||spec["ttl"]==null)spec["ttl"]=8000;
   AddMark(key,group,spec);
   Canvas.SetLeft(group,bx);Canvas.SetTop(group,by);
 }

 static void AddMark(string key,UIElement view,Dictionary<string,object> spec){
   key=String.IsNullOrEmpty(key)?"m"+(++seq):key;
   for(int i=marks.Count-1;i>=0;i--)if(marks[i].Key==key){layer.Children.Remove(marks[i].View);marks.RemoveAt(i);}
   bool keep=Bool(spec,"keep");double ttl=Num(spec,"ttl",12000);
   if(ttl<=0&&!keep)ttl=12000;
   DateTime until=keep||ttl<=0?DateTime.MaxValue:DateTime.UtcNow.AddMilliseconds(ttl);
   while(marks.Count>=36){
     int idx=marks.FindIndex(m=>m.Key!="risky-prompt");
     if(idx<0)idx=0;
     layer.Children.Remove(marks[idx].View);marks.RemoveAt(idx);
   }
   layer.Children.Add(view);
   marks.Add(new Mark{Key=key,View=view,Spec=spec,Until=until});
 }

 static void Expire(){
   var now=DateTime.UtcNow;bool removed=false;
   for(int i=marks.Count-1;i>=0;i--){
     if(marks[i].Until<=now&&marks[i].Key!="risky-prompt"){layer.Children.Remove(marks[i].View);marks.RemoveAt(i);removed=true;}
   }
   // Keep the risk card until explicitly erased or confirmed (TTL=0, keep=true already handles it).
   foreach(var m in marks.Where(x=>x.Key=="risky-prompt"&&x.Until<now).ToList()){m.Until=DateTime.MaxValue;}
   if(removed&&layer!=null)layer.UpdateLayout();
 }

 static double TextWidthEst(string text,double fontSize){
   double w=0;foreach(char c in text){w+=c>127?fontSize:fontSize*0.58;}
   return Math.Min(560,Math.Max(80,w));
 }

 static void DrawSpec(Dictionary<string,object> spec){
   string op=Str(spec,"op");
   if(op=="clear"){ClearMarks();return;}
   if(op=="erase"){
     string target=Str(spec,"targetId");
     if(target!=""){
       for(int i=marks.Count-1;i>=0;i--)if(marks[i].Key==target){layer.Children.Remove(marks[i].View);marks.RemoveAt(i);}
     }else{
       var tl=Pt(Num(spec,"x"),Num(spec,"y"));var br=Pt(Num(spec,"x")+Num(spec,"w"),Num(spec,"y")+Num(spec,"h"));
       var r=new Rect(tl,br);
       for(int i=marks.Count-1;i>=0;i--){
         var m=marks[i];var bounds=VisualTreeHelper.GetDescendantBounds(m.View);
         if(bounds.Width>0&&bounds.Height>0&&r.IntersectsWith(new Rect(Canvas.GetLeft(m.View),Canvas.GetTop(m.View),bounds.Width,bounds.Height))){layer.Children.Remove(m.View);marks.RemoveAt(i);}
       }
     }
     return;
   }
   if(op=="style"){
     styleBg=Str(spec,"bg",styleBg);styleFg=Str(spec,"fg",styleFg);styleAccent=Str(spec,"accent",styleAccent);
     styleFont=Math.Max(12,Math.Min(48,Num(spec,"fontSize",styleFont)));
     // Re-render existing text marks with the new style so already-visible text updates too.
     var old=marks.ToList();
     var now=DateTime.UtcNow;
     foreach(var m in marks){layer.Children.Remove(m.View);}
     marks.Clear();
     foreach(var m in old){
       var ns=new Dictionary<string,object>(m.Spec??new Dictionary<string,object>());
       string v=Str(ns,"op");
       if(v=="text"||v=="label"||v=="card"||v=="answer"||v=="status"||v=="caption"){
         ns["fg"]=styleFg;if(v!="text"&&v!="label")ns["bg"]=styleBg;
         ns["fontSize"]=styleFont;
       }
       if(m.Until==DateTime.MaxValue){ns["keep"]=true;ns["ttl"]=0;}
       else{double remain=(m.Until-now).TotalMilliseconds;if(remain<1500)continue;ns["ttl"]=remain;ns["keep"]=false;}
       DrawSpec(ns);
     }
     return;
   }
   if(op=="hide"){if(window!=null)window.Visibility=Visibility.Collapsed;return;}
   if(op=="show"){if(window!=null)window.Visibility=Visibility.Visible;return;}

   EnsureWindow();
   if(window.Visibility!=Visibility.Visible)window.Visibility=Visibility.Visible;
   string key=Str(spec,"id","");
   string inkColor=Str(spec,"color",styleAccent);
   Brush ink=Brush(inkColor,ParseColor(styleAccent,Colors.DeepSkyBlue));
   double thickness=Math.Max(1,Math.Min(24,Num(spec,"width",3)));
   string text=Str(spec,"text",Str(spec,"label",""));

   if(op=="box"||op=="highlight"){
     var p1=Pt(Num(spec,"x"),Num(spec,"y"));var p2=Pt(Num(spec,"x")+Num(spec,"w"),Num(spec,"y")+Num(spec,"h"));
     var r=new Rectangle{Width=Math.Max(2,p2.X-p1.X),Height=Math.Max(2,p2.Y-p1.Y),Stroke=ink,
       StrokeThickness=op=="highlight"?Math.Max(1,thickness*0.5):thickness,RadiusX=6,RadiusY=6,
       Fill=op=="highlight"?WithAlpha(ink,0.24):WithAlpha(ink,0.07)};
     var group=new Canvas{IsHitTestVisible=false};
     Canvas.SetLeft(r,0);Canvas.SetTop(r,0);group.Children.Add(r);
     if(text!=""){
       var badge=MakeBadge(text,WithAlpha(Brush(styleBg,Colors.Black),1),Brush(styleFg,Colors.White),Math.Max(14,styleFont-3),true);
       badge.Measure(new Size(480,120));
       double bx=ClampD(p1.X,8,Math.Max(8,layer.ActualWidth-badge.DesiredSize.Width-8)),by=p1.Y-badge.DesiredSize.Height-8;
       if(by<8)by=p2.Y+8;
       if(by+badge.DesiredSize.Height>layer.ActualHeight-8)by=Math.Max(8,p1.Y+badge.DesiredSize.Height+8);
       Canvas.SetLeft(badge,bx-p1.X);Canvas.SetTop(badge,by-p1.Y);group.Children.Add(badge);
     }
     AddMark(key,group,spec);
     Canvas.SetLeft(group,p1.X);Canvas.SetTop(group,p1.Y);
     return;
   }
   if(op=="ellipse"){
     var p1=Pt(Num(spec,"x"),Num(spec,"y"));var p2=Pt(Num(spec,"x")+Num(spec,"w"),Num(spec,"y")+Num(spec,"h"));
     var group=new Canvas{IsHitTestVisible=false};
     var e=new Ellipse{Width=Math.Max(2,p2.X-p1.X),Height=Math.Max(2,p2.Y-p1.Y),Stroke=ink,StrokeThickness=thickness,Fill=WithAlpha(ink,0.08)};
     group.Children.Add(e);
     if(text!=""){
       var badge=MakeBadge(text,Brush(styleBg,Colors.Black),Brush(styleFg,Colors.White),Math.Max(14,styleFont-3),true);
       badge.Measure(new Size(480,120));
       double by=p1.Y-badge.DesiredSize.Height-8-p1.Y;if(by<4-p1.Y)by=p2.Y-p1.Y+8;
       Canvas.SetLeft(badge,0);Canvas.SetTop(badge,by);group.Children.Add(badge);
     }
     AddMark(key,group,spec);Canvas.SetLeft(group,p1.X);Canvas.SetTop(group,p1.Y);
     return;
   }
   if(op=="line"||op=="arrow"){
     var p1=Pt(Num(spec,"x"),Num(spec,"y"));var p2=Pt(Num(spec,"x2"),Num(spec,"y2"));
     var group=new Canvas{IsHitTestVisible=false};
     var ln=new Line{X1=p1.X,Y1=p1.Y,X2=p2.X,Y2=p2.Y,Stroke=ink,StrokeThickness=thickness};
     group.Children.Add(ln);
     if(op=="arrow"){
       var dx=p2.X-p1.X;var dy=p2.Y-p1.Y;var len=Math.Sqrt(dx*dx+dy*dy);
       if(len>0.5){dx/=len;dy/=len;var head=Math.Min(22,Math.Max(10,thickness*4));
         var poly=new Polygon{Fill=ink,Points=new PointCollection{new Point(p2.X,p2.Y),new Point(p2.X-dx*head-dy*head*0.45,p2.Y-dy*head+dx*head*0.45),new Point(p2.X-dx*head+dy*head*0.45,p2.Y-dy*head-dx*head*0.45)}};group.Children.Add(poly);}
     }
     if(text!=""){
       var badge=MakeBadge(text,Brush(styleBg,Colors.Black),Brush(styleFg,Colors.White),Math.Max(14,styleFont-3),true);
       badge.Measure(new Size(480,120));
       double mx=ClampD((p1.X+p2.X)/2-badge.DesiredSize.Width/2,8,Math.Max(8,layer.ActualWidth-badge.DesiredSize.Width-8)),my=(p1.Y+p2.Y)/2;
       double top=my-badge.DesiredSize.Height-14;if(top<8)top=my+14;
       Canvas.SetLeft(badge,mx);Canvas.SetTop(badge,top);
       group.Children.Add(badge);
     }
     AddMark(key,group,spec);
     return;
   }
   if(op=="polyline"){
     var pts=AsList(spec.ContainsKey("points")?spec["points"]:null);
     if(pts==null)return;
     var pc=new PointCollection();
     var vals=new List<double>();foreach(object o in pts)vals.Add(Convert.ToDouble(o));
     for(int i=0;i+1<vals.Count;i+=2){var p=Pt(vals[i],vals[i+1]);pc.Add(p);}
     var poly=new Polyline{Stroke=ink,StrokeThickness=Math.Max(2,Num(spec,"width",4)),StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,Points=pc,
       Opacity=spec.ContainsKey("opacity")?Num(spec,"opacity",1):1};
     var group=new Canvas{IsHitTestVisible=false};group.Children.Add(poly);
     AddMark(key,group,spec);
     return;
   }
   if(op=="point"){
     var c=Pt(Num(spec,"x"),Num(spec,"y"));
     var group=new Canvas{IsHitTestVisible=false};
     var outer=new Ellipse{Width=36,Height=36,Stroke=ink,StrokeThickness=3,Fill=WithAlpha(ink,0.12)};
     Canvas.SetLeft(outer,c.X-18);Canvas.SetTop(outer,c.Y-18);group.Children.Add(outer);
     var inner=new Ellipse{Width=8,Height=8,Fill=ink};Canvas.SetLeft(inner,c.X-4);Canvas.SetTop(inner,c.Y-4);group.Children.Add(inner);
     if(text!=""){
       var badge=MakeBadge(text,Brush(styleBg,Colors.Black),Brush(styleFg,Colors.White),styleFont-2,true);badge.Measure(new Size(480,120));
       double lx=c.X+24;if(lx+badge.DesiredSize.Width>layer.ActualWidth-8)lx=c.X-24-badge.DesiredSize.Width;
       double ly=ClampD(c.Y-badge.DesiredSize.Height/2,8,Math.Max(8,layer.ActualHeight-badge.DesiredSize.Height-8));
       Canvas.SetLeft(badge,lx);Canvas.SetTop(badge,ly);group.Children.Add(badge);
     }
     AddMark(key,group,spec);return;
   }
   if(op=="step"){
     var c=Pt(Num(spec,"x"),Num(spec,"y"));int n=(int)Math.Max(1,Math.Min(99,Num(spec,"n",1)));
     var group=new Canvas{IsHitTestVisible=false};
     var badge=new Border{Width=38,Height=38,CornerRadius=new CornerRadius(19),Background=ink,Child=new TextBlock{Text=n.ToString(),Foreground=Brushes.White,FontWeight=FontWeights.Bold,FontSize=19,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center}};
     Canvas.SetLeft(badge,c.X-19);Canvas.SetTop(badge,c.Y-19);group.Children.Add(badge);
     if(text!=""){
       var lb=MakeBadge(text,Brush(styleBg,Colors.Black),Brush(styleFg,Colors.White),styleFont-2,true);lb.Measure(new Size(480,120));
       double lx=c.X+26;if(lx+lb.DesiredSize.Width>layer.ActualWidth-8)lx=c.X-26-lb.DesiredSize.Width;
       Canvas.SetLeft(lb,lx);Canvas.SetTop(lb,c.Y-lb.DesiredSize.Height/2);group.Children.Add(lb);
     }
     AddMark(key,group,spec);return;
   }
   if(op=="label"||op=="text"){
     var p=Pt(Num(spec,"x"),Num(spec,"y"));
     string fg=Str(spec,"fg",styleFg),bg=Str(spec,"bg",styleBg);
     double fs=Num(spec,"fontSize",styleFont);
     UIElement el;
     if(op=="text")el=new TextBlock{Text=text,Foreground=Brush(fg,Colors.White),FontFamily=new FontFamily("Microsoft YaHei UI"),FontSize=fs,FontWeight=FontWeights.SemiBold,Effect=new DropShadowEffect{Color=Colors.Black,BlurRadius=6,ShadowDepth=1}};
     else el=MakeBadge(text,Brush(bg,Colors.Black),Brush(fg,Colors.White),fs,false);
     el.Measure(new Size(520,220));var fe=(FrameworkElement)el;
     double lx=ClampD(p.X,8,Math.Max(8,layer.ActualWidth-fe.DesiredSize.Width-8)),ly=ClampD(p.Y,8,Math.Max(8,layer.ActualHeight-fe.DesiredSize.Height-8));
     var wrap=new Canvas{IsHitTestVisible=false};Canvas.SetLeft(el,0);Canvas.SetTop(el,0);wrap.Children.Add(el);
     if(!spec.ContainsKey("ttl")||spec["ttl"]==null)spec["ttl"]=9000;
     AddMark(key,wrap,spec);Canvas.SetLeft(wrap,lx);Canvas.SetTop(wrap,ly);return;
   }
   if(op=="card"){DrawCaption(spec,String.IsNullOrEmpty(key)?"card-default":key);return;}
   if(op=="caption"){DrawCaption(spec,"caption-default");return;}
   if(op=="answer"&&!Bool(spec,"keep")){DrawCaption(spec,"answer-default");return;}
   if(op=="answer"||op=="status"){
     string fg=Str(spec,"fg",styleFg),bg=Str(spec,"bg",styleBg);double fs=Num(spec,"fontSize",styleFont);
     var border=new Border{Background=Brush(bg,Colors.Black),CornerRadius=new CornerRadius(14),Padding=new Thickness(20,14,20,14),
       BorderBrush=WithAlpha(Brush(inkColor,Colors.DeepSkyBlue),0.55),BorderThickness=new Thickness(1.5),
       Effect=new DropShadowEffect{BlurRadius=22,ShadowDepth=4,Opacity=0.42},
       Child=new TextBlock{Text=text,Foreground=Brush(fg,Colors.White),FontFamily=new FontFamily("Microsoft YaHei UI"),FontSize=fs,LineHeight=fs*1.45,TextWrapping=TextWrapping.Wrap}};
     border.Measure(new Size(680,640));
     double W=layer.ActualWidth>100?layer.ActualWidth:virtualW,H=layer.ActualHeight>100?layer.ActualHeight:virtualH;
     // Only persistent confirmation cards reach here; place prominently centered, not corner.
     double bx=Math.Max(12,(W-border.DesiredSize.Width)/2),by=Math.Max(110,H*0.24-border.DesiredSize.Height/2);
     var wrap=new Canvas{IsHitTestVisible=false};wrap.Children.Add(border);
     if(String.IsNullOrEmpty(key))key="risky-prompt";
     AddMark(key,wrap,spec);Canvas.SetLeft(wrap,bx);Canvas.SetTop(wrap,by);return;
   }
 }

 public static void Apply(Dictionary<string,object> msg){
   if(msg==null)return;
   if(AsMap(msg.ContainsKey("overlay")?msg["overlay"]:null)!=null)msg=AsMap(msg["overlay"]);
   try{DrawSpec(msg);}catch(FormatException){}catch(InvalidCastException){}
 }
 public static void ClearMarks(){
   marks.Clear();
   if(layer!=null)layer.Children.Clear();
 }
 public static void Reset(){
   ClearMarks();
   if(window!=null){var w=window;window=null;w.Close();}
   window=null;layer=null;
 }
}
