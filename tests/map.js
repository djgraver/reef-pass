// top-down map: depth shading, crest lines every 1s (colour = H), break points
const fs=require('fs');let src=fs.readFileSync(__dirname+'/../src/physics.js','utf8');
const args=process.argv.slice(2);const H0=+args[0];const outf=args[1]||'/tmp/map.ppm';
for(const kv of args.slice(2)){const [k,v]=kv.split('=');src=src.replace(new RegExp(k+': [-0-9.]+'),k+': '+v);}
eval(src); const S=globalThis.SurfPhys;
const X0=-120,X1=160,Z0=-200,Z1=180,sc=2; const W=(X1-X0)*sc,Hh=(Z1-Z0)*sc;
const img=Buffer.alloc(W*Hh*3);
function put(x,z,r,g,b){const px=Math.round((x-X0)*sc),py=Math.round((Z1-z)*sc);if(px<0||py<0||px>=W||py>=Hh)return;const o=(py*W+px)*3;img[o]=r;img[o+1]=g;img[o+2]=b;}
for(let py=0;py<Hh;py++)for(let px=0;px<W;px++){const x=X0+px/sc,z=Z1-py/sc;const h=S.depth(x,z);let r,g,b;
 if(h<0){r=200;g=180;b=120;} else {const t=Math.min(1,h/15);r=40+60*(1-t);g=90+120*(1-t);b=120+100*(1-t); if(Math.abs((h%2)-1)<0.04*sc){r-=25;g-=25;b-=25;}}
 const o=(py*W+px)*3;img[o]=r;img[o+1]=g;img[o+2]=b;}
const w=new S.Wave(H0,-660);const dt=1/30;let k=0;
for(let t=0;t<100&&!w.dead;t+=dt){w.step(dt);k++;
 if(k%30===0){for(let i=0;i<S.NCOL;i++){const x=S.COLX0+i;if(x<X0||x>X1)continue;const H=w.colH[i];const br=w.colAge[i]>=0;
   const v=Math.min(255,H/3*255); if(br) put(x,w.colZ[i],255,255,255); else put(x,w.colZ[i],v,40,255-v);}}
 for(let i=0;i<S.NCOL;i++){if(w.breakT[i]>=0&&Math.abs(w.breakT[i]-t)<dt*0.5){const x=S.COLX0+i;for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)put(x+a*0.5,w.colZ[i]+b*0.5,255,230,0);}}
}
fs.writeFileSync(outf,Buffer.concat([Buffer.from(`P6 ${W} ${Hh} 255\n`),img]));
