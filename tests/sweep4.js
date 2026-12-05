const fs=require('fs');let src=fs.readFileSync(__dirname+'/../src/physics.js','utf8');
const args=process.argv.slice(2);const H0=+args[0];
for(const kv of args.slice(1)){const [k,v]=kv.split('=');src=src.replace(new RegExp(k+': [-0-9.]+'),k+': '+v);}
eval(src); const S=globalThis.SurfPhys;
const w=new S.Wave(H0,-660); const dt=1/30;
for(let t=0;t<110 && !w.dead;t+=dt){ w.step(dt); }
const out=[];let prev=null;
for(let x=+(process.env.XA||-16);x<=+(process.env.XB||72);x+=+(process.env.XS||4)){const i=x-S.COLX0; const bt=w.breakT[i]; if(bt<0){out.push(`${x}: none`);continue;}
 // crest z at break: approximate from reef? we record via separate pass below
 out.push(`${x}: t${bt.toFixed(1)} Hb${w.colHb[i].toFixed(2)} xi${w.colXi[i].toFixed(2)}`+(prev!==null?` dt${(bt-prev).toFixed(2)}`:''));prev=bt;}
console.log(args.join(' ')+'\n  '+out.join('\n  '));
