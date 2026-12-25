/* 乙「晶岛」：六棱水晶。uA = (点亮的高度 0–1, 亮度, 琥珀心 0/1, 布局)，uB = (画面半宽, 画面中心 y, 俯角, 种子)
 * 布局 1 滑块五档 / 2 岛底垂晶 / 3 输入框角上的晶簇 / 4 单根晶柱 */
struct C{vec3 o,u,v,w;float r,h,t;float lit;};
C mk(vec3 o,vec3 up,float r,float h,float t,float rot,float lit){vec3 y=normalize(up),x=normalize(cross(y,vec3(.13,.05,1.))),z=cross(x,y);float c=cos(rot),s=sin(rot);return C(o,x*c+z*s,y,z*c-x*s,r,h,t,lit);}
int count(){int L=int(uA.w+.5);return L==1?15:L==2?9:L==3?9:1;}
C get(int i){int L=int(uA.w+.5);float f=float(i),s=uB.w;vec3 q=h3(f+s*31.);
  if(L==1){int st=i/3,k=i-st*3;float S=float(st),x=(S-2.)*.42,H=.19+.10*S+.008*S*S;
    if(k==0)return mk(vec3(x,0,0),vec3((q.x-.5)*.12,1,.02),.052+.007*S,H*.76,H*.27,.40+.22*q.y,1.);
    float sg=k==1?-1.:1.;return mk(vec3(x+sg*(.055+.008*S),0,.03*(q.z-.3)),vec3(sg*(.30+.16*q.x),1,.12),.028+.005*S,H*(.32+.16*q.y),H*.13,q.z*2.,1.);}
  if(L==2){float xs[9]=float[9](-.70,-.47,-.40,-.10,.03,.10,.42,.50,.74),ls[9]=float[9](.10,.19,.11,.14,.25,.16,.20,.10,.10);float x=xs[i],l=ls[i];
    return mk(vec3(x,-.012,.055),vec3(x*.45+(q.x-.5)*.40,-1,.62),.017+.085*l,l*.82,l*.36,.35+.3*q.y,.55+.45*q.x);}
  if(L==3){float a[9]=float[9](0.,-.13,.12,-.23,.24,.05,-.07,.33,-.33);float hh[9]=float[9](.62,.44,.50,.27,.31,.24,.20,.16,.15);float x=a[i];
    return mk(vec3(x,0,(q.z-.5)*.16+(i>4?.10:0.)),vec3(x*1.15+(q.x-.5)*.14,1,.10*(q.y-.3)),.040+.055*hh[i],hh[i]*.76,hh[i]*.27,.36+.3*q.y,.6+.4*q.x);}
  return mk(vec3(0),vec3(.0,1,0),.115,.78,.22,.47,1.);}
/* 凸体求交：六个侧面、六个尖面、一个底面 */
bool hull(C c,vec3 o,vec3 d,out float t0,out float t1,out vec3 n0,out vec3 n1){
  t0=-1e9;t1=1e9;n0=n1=vec3(0,1,0);float ap=c.r*.866;
  for(int i=0;i<13;i++){vec3 n;float k;
    if(i<6){float a=float(i)*1.0472+.5236;n=vec3(cos(a),0,sin(a));k=ap*(i==1||i==4?.86:1.);}
    else if(i<12){float a=float(i-6)*1.0472+.5236;float q=1.+.35*sin(float(i)*2.4);n=normalize(vec3(cos(a)*c.t*q,ap,sin(a)*c.t*q));k=n.y*(c.h+c.t);}
    else{n=vec3(0,-1,0);k=0.;}
    float dn=dot(n,d),e=k-dot(n,o);if(abs(dn)<1e-6){if(e<0.)return false;continue;}float t=e/dn;
    if(dn<0.){if(t>t0){t0=t;n0=n;}}else if(t<t1){t1=t;n1=n;}if(t0>t1)return false;}
  return t1>1e-5;}
/* 岛底的岩石：七块互相咬住的凸多面体 */
bool rock(int i,vec3 o,vec3 d,out float t0,out vec3 n0,out float id){
  float f=float(i),x=(f-3.)*.245+(h1(f+70.)-.5)*.06,m=pow(1.-min(abs(x)/1.02,1.)*min(abs(x)/1.02,1.),.7),t1=1e9;vec3 c=vec3(x,0,-.05);o-=c;t0=-1e9;n0=vec3(0,1,0);id=0.;
  for(int k=0;k<17;k++){float g=float(k);vec3 n;float w;
    if(k==0){n=vec3(0,1,0);w=.004;}
    else{float a=(g+h1(f*9.+g))*2.39996,y=-.10-.88*h1(f*5.+g*3.+2.);float r=sqrt(1.-y*y);n=normalize(vec3(cos(a)*r,y*1.9,sin(a)*r));vec3 e=vec3(.21,.23*m*m*m+.026,.16);w=length(n*e)*(.80+.22*h1(f*3.+g*7.));}
    float dn=dot(n,d),e=w-dot(n,o);if(abs(dn)<1e-6){if(e<0.)return false;continue;}float t=e/dn;if(dn<0.){if(t>t0){t0=t;n0=n;id=g;}}else t1=min(t1,t);if(t0>t1)return false;}
  return t1>0.;}
float nz(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);float s=0.;for(int k=0;k<8;k++){vec3 o=vec3(k&1,(k>>1)&1,k>>2);vec3 w=mix(1.-f,f,o);s+=w.x*w.y*w.z*h1(dot(i+o,vec3(1.,57.,113.)));}return s;}
float edge(C c,vec3 p,vec3 n){float ap=c.r*.866,m=1e9;// 到最近一条棱的距离
  for(int i=0;i<12;i++){vec3 q;float k;if(i<6){float a=float(i)*1.0472+.5236;q=vec3(cos(a),0,sin(a));k=ap*(i==1||i==4?.86:1.);}else{float a=float(i-6)*1.0472+.5236;float g=1.+.35*sin(float(i)*2.4);q=normalize(vec3(cos(a)*c.t*g,ap,sin(a)*c.t*g));k=q.y*(c.h+c.t);}
    if(dot(q,n)>.999)continue;m=min(m,(k-dot(q,p))/sqrt(max(1.-dot(q,n)*dot(q,n),.02)));}return m;}
vec3 glow(C c,vec3 p,float len){float H=c.h+c.t,y=clamp(p.y/H,0.,1.);float L=uA.x,on=ss(L+.015,L-.015,y);
  vec3 cool=mix(G1,G2,y*.9+.05);vec3 warm=mix(vec3(1.,.66,.26),AM,y);vec3 col=mix(mix(pow(cool,vec3(1.25)),vec3(.62,.70,.95),.20),warm*warm*1.25,uA.z);
  float rr=length(p.xz)/c.r;float core=mix(1.25,.55,rr);
  float e=(int(uA.w+.5)==2||int(uA.w+.5)==3)?exp(-y*3.4)*1.15:(on*(.16+.62*exp(-y*2.6)+.30*ss(.75,1.,y))+1.4*exp(-pow((y-L)*16.,2.))*step(.02,L)*step(L,.985));
  return col*e*core*uA.y*c.lit*(1.-exp(-len/c.r*.55));}
void main(){
  vec2 j=vec2(h2(gl_FragCoord.xy+uSeed*7.1),h2(gl_FragCoord.yx+uSeed*13.7))-.5;
  vec2 uv=(gl_FragCoord.xy+j-.5*uRes)/uRes.x*2.*uB.x;float el=uB.z;
  vec3 f=normalize(vec3(0,-sin(el),-cos(el))),r=vec3(1,0,0),u=cross(r,f);vec3 P=vec3(0,uB.y,0)+r*uv.x+u*uv.y-f*4.;vec3 rd=normalize(f+r*uv.x*.05);
  frag=vec4(0);float T=1e9;int id=-1;vec3 N;int n=count();
  for(int i=0;i<n;i++){C c=get(i);vec3 o=P-c.o;o=vec3(dot(o,c.u),dot(o,c.v),dot(o,c.w));vec3 d=vec3(dot(rd,c.u),dot(rd,c.v),dot(rd,c.w));float a,b;vec3 n0,n1;if(hull(c,o,d,a,b,n0,n1)&&a>0.&&a<T){T=a;id=i;N=n0;}}
  if(int(uA.w+.5)==2){int rid=-1;float g=0.;vec3 rn;for(int i=0;i<7;i++){float a,q;vec3 n0;if(rock(i,P,rd,a,n0,q)&&a>0.&&a<T){T=a;rid=i;rn=n0;g=q;}}
    if(rid>=0){vec3 p=P+rd*T;float w=nz(p*9.)*.8+nz(p*21.)*.4,lay=sin((p.y*1.0+p.x*.10+w*.035)*62.),b=nz(p*vec3(60.,150.,60.))*.55+nz(p*vec3(150.,320.,150.))*.45;
      vec3 bn=normalize(rn+(vec3(nz(p*120.),nz(p*120.+9.),nz(p*120.+21.))-.5)*.55+vec3(0,lay*.16,0));
      float sun=max(dot(bn,normalize(vec3(.30,.62,.72))),0.),rim=pow(1.-max(dot(-rd,rn),0.),2.);vec3 alb=vec3(.060,.068,.095)*(.62+.55*b)*(.86+.16*lay)*(.8+.4*h1(g+float(rid)*13.));
      vec3 c=alb*(vec3(1.7,1.95,2.6)*sun+vec3(.22,.28,.50))+vec3(.02,.03,.07)*rim;
      float cr=abs(nz(p*vec3(7.,30.,7.)+3.+w*.8)-.5),k=ss(.012,.0,cr)*ss(.52,.72,nz(p*6.+40.));c*=1.-.6*ss(.05,.0,cr)*ss(.52,.72,nz(p*5.+40.));c+=mix(G1,G2,nz(p*4.))*k*.9;
      c*=ss(-.30,-.02,p.y)*.55+.45;
      frag=vec4(c,1.);return;}}
  if(id<0)return;C c=get(id);mat3 M=mat3(c.u,c.v,c.w);vec3 o=(P-c.o)*M,d=rd*M;vec3 p=o+d*T;float H=c.h+c.t;
  // 晶面不是完美的平：带一点生长纹
  vec3 nn=normalize(N+vec3(sin(p.y/c.r*7.+p.x/c.r*3.),0,cos(p.y/c.r*5.+p.z/c.r*4.))*.035);
  vec3 col=vec3(0);vec3 tint=mix(mix(G1,G2,clamp(p.y/H,0.,1.)),vec3(1.,.72,.38),uA.z*.8);
  for(int ch=0;ch<3;ch++){vec3 q=p,v=refract(d,nn,1./(1.50+.035*float(ch)));float A=0.,Tr=1.;
    for(int b=0;b<6;b++){float a0,b0;vec3 n0,n1;if(!hull(c,q+v*1e-4,v,a0,b0,n0,n1))break;b0=max(b0,1e-4);
      A+=Tr*glow(c,q+v*b0*.5,b0)[ch];Tr*=exp(-(1.-tint[ch]*.9)*b0/c.r*.22);q+=v*b0;
      if(n1.y<-.5){A+=Tr*(int(uA.w+.5)==2||int(uA.w+.5)==3?.25:.06)*tint[ch]*uA.y;Tr=0.;break;}
      vec3 e=refract(v,-n1,1.50+.035*float(ch));float F=1.;if(dot(e,e)>0.){F=.04+.96*pow(1.-max(dot(e,n1),0.),5.);A+=Tr*(1.-F)*env(normalize(M*e))[ch]*.95;}
      Tr*=F;v=reflect(v,-n1);if(Tr<.03)break;}
    col[ch]=A;}
  float F=.04+.96*pow(1.-max(dot(-d,nn),0.),5.);col=col*(1.-F)+env(normalize(M*reflect(d,nn)))*F*1.15;
  float ed=edge(c,p,N),w=2.*uB.x/uRes.x;float k=ss(w*1.7+c.r*.045,0.,ed);col+=mix(vec3(1),tint,.45)*k*(.16+.55*pow(max(dot(normalize(M*N),normalize(vec3(-.45,.75,.5))),0.),2.))*(.6+.6*uA.y);
  if(int(uA.w+.5)==2)col*=ss(0.,.02,-(M*p+c.o).y+.012)*.9+.1;
  frag=vec4(col,1.);
}
