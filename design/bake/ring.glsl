/* 甲「星环」：倾斜的玻璃金属环。uA = (镜头抬高角, 视距, 环心下移, 哪一半：0 全部 1 后 2 前) */
const float R1=1.0,R0=.880,H=.014;
float sd(vec3 p){float r=length(p.xz);
  vec2 q=vec2(abs(r-(R1+R0)*.5)-(R1-R0)*.5,abs(p.y)-H);float d=length(max(q,0.))+min(max(q.x,q.y),0.)-.006;
  // 外沿、内沿各一道车出来的凸棱
  vec2 e=vec2(r-R1,p.y);d=min(d,length(e)-.019);e=vec2(r-R0,p.y);d=min(d,length(e)-.013);return d;}
vec3 nor(vec3 p){vec2 e=vec2(.0006,0);return normalize(vec3(sd(p+e.xyy)-sd(p-e.xyy),sd(p+e.yxy)-sd(p-e.yxy),sd(p+e.yyx)-sd(p-e.yyx)));}
void main(){
  vec2 j=vec2(h2(gl_FragCoord.xy+uSeed*7.1),h2(gl_FragCoord.yx+uSeed*13.7))-.5;
  vec2 uv=(gl_FragCoord.xy+j-.5*uRes)/uRes.x;uv.y+=uA.z;
  float el=uA.x,D=uA.y;vec3 ro=vec3(0,sin(el),cos(el))*D,f=normalize(-ro),r=vec3(1,0,0),u=cross(r,f);
  vec3 rd=normalize(f*1.0*D*.46+uv.x*r+uv.y*u);// 焦距跟视距走，环宽不变
  float t=max((ro.y-.06)/-rd.y,0.);vec3 p;bool hit=false;
  for(int i=0;i<70;i++){p=ro+rd*t;float d=sd(p);if(d<.0004){hit=true;break;}t+=d*.9;if(p.y<-.08)break;}
  frag=vec4(0);if(!hit)return;if(uA.w>.5&&(uA.w<1.5?p.z>0.:p.z<=0.))return;
  vec3 n=nor(p);float rr=length(p.xz),k=(rr-R0)/(R1-R0);vec3 tc=normalize(vec3(-p.z,0,p.x));
  bool face=k>.10&&k<.90&&n.y>.7;float fz=1.;
  vec3 c=vec3(0);float fr=.04+.96*pow(1.-max(dot(-rd,n),0.),5.);
  float a=atan(p.x,p.z);
  if(face){// 盘面：放射拉丝，高光沿圆周散开；上面盖一层清玻璃
    vec3 br=vec3(0);for(int i=-3;i<4;i++){vec3 m=normalize(n+tc*(float(i)+h1(uSeed+float(i))-.5)*.10);br+=env(reflect(rd,m))*(4.-abs(float(i)));}br/=16.;
    c=br*vec3(.20,.225,.28)+env(reflect(rd,n))*fr*.55;c+=vec3(.05,.058,.08)*(pow(abs(sin(a*2.+.7)),14.)+.6*pow(abs(sin(a*3.-1.1)),22.));
    c+=vec3(.010,.016,.036);
    // 刻度由界面按数据画，这里只留磨砂盘面
    c*=.55+.45*ss(.08,.2,k)*ss(.92,.8,k);
  }else{vec3 rf=vec3(0);for(int i=0;i<3;i++){vec3 m=normalize(n+(h3(uSeed*3.1+float(i))-.5)*.05);rf[i]=env(reflect(rd,m))[i]*1.0;}
    vec3 tr=vec3(0);for(int i=0;i<3;i++){vec3 q=refract(rd,n,1./(1.42+.05*float(i)));tr[i]=env(normalize(q+n*.35))[i];}
    c=rf*(.20+.62*fr)+tr*.30+vec3(.012,.018,.034);}
  // 近处亮、远处沉进夜里
  float dep=ss(-1.05,1.05,p.z);c*=mix(.42,1.05,dep);
  // 星在环心上方：朝里的棱被照亮
  c+=mix(G1,G2,ss(-1.,1.,p.x))*pow(max(dot(n,normalize(vec3(0,.35,0)-p)),0.),6.)*.35;
  frag=vec4(c,face?.60:.90);// 盘面半透，看得见后面
}
