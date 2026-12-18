import test from 'node:test';
import assert from 'node:assert/strict';
import type { EvaluationForm } from '../types';
import { solveHomography, applyMatrix, type GrayImage, type Point } from './engine.ts';
import { detectSheet } from './liveScan.ts';
import { LAYOUT_V2, buildTemplate } from './template.ts';
import { renderScan } from './synthetic.ts';
const form = { id:'f', title:'t', description:'', status:'published', version:1, sections:[{id:'s',title:'R',questions:[{id:'q1',label:'a',type:'rating_scale',required:true,scaleMin:1,scaleMax:5}]}]} as unknown as EvaluationForm;
const template = buildTemplate(form, LAYOUT_V2, 'K7QXM2PD');
const page = renderScan(template, 1, { dpi: 100, marks: { q1:[3], __consent__:[0] } });
function frame(corners: Point[], w=720,h=960, opt:{blur?:number,noise?:number,grad?:number,table?:number}={}): GrayImage {
  const H = solveHomography(corners, [{x:0,y:0},{x:page.width,y:0},{x:page.width,y:page.height},{x:0,y:page.height}])!;
  const d = new Float32Array(w*h);
  for (let y=0;y<h;y++) for (let x=0;x<w;x++){ const p=applyMatrix(H,x+.5,y+.5); const px=Math.floor(p.x),py=Math.floor(p.y);
    let v = px>=0&&py>=0&&px<page.width&&py<page.height ? page.data[py*page.width+px] : (opt.table??95);
    if (opt.grad) v *= 1 - opt.grad*(x/w);
    if (opt.noise) v += ((((x*31+y*17)%97)/97-.5))*opt.noise;
    d[y*w+x]=v; }
  let src=d;
  for (let r=0;r<(opt.blur||0);r++){ const o=new Float32Array(w*h); for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){let s=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)s+=src[(y+dy)*w+x+dx];o[y*w+x]=s/9;} src=o; }
  return {width:w,height:h,data:Uint8ClampedArray.from(src)};
}
const sc=(f:number,w=720,h=960,rot=0)=>{const cx=w/2,cy=h/2,pw=w*f,ph=pw*page.height/page.width;const pts=[[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]].map(([a,b])=>{const x=a*pw,y=b*ph;return {x:cx+x*Math.cos(rot)-y*Math.sin(rot),y:cy+x*Math.sin(rot)+y*Math.cos(rot)}});return pts;};
test('the corner squares are found in harder camera frames (far away, blurry, dim, noisy, wide or sideways frame)', () => {
  const cases: Record<string, GrayImage> = {
    'fill 0.9': frame(sc(.9)), 'fill 0.75': frame(sc(.75)), 'fill 0.6': frame(sc(.6)), 'fill 0.5': frame(sc(.5)),
    'blur3': frame(sc(.85),720,960,{blur:3}), 'blur6': frame(sc(.85),720,960,{blur:6}),
    'noise60': frame(sc(.85),720,960,{noise:60}), 'grad .5': frame(sc(.85),720,960,{grad:.5}), 'grad .7': frame(sc(.85),720,960,{grad:.7}),
    'rot 10deg': frame(sc(.8,720,960,.17)), 'rot 25deg': frame(sc(.75,720,960,.44)),
    'dark table 40': frame(sc(.85),720,960,{table:40}), 'white table 240': frame(sc(.85),720,960,{table:240}),
    'landscape frame': frame(sc(.34,1280,720,Math.PI/2),1280,720), 'high-res 1920x1440 landscape rot90': frame(sc(.5,1920,1080,Math.PI/2),1920,1080),
  };
  for (const [k,f] of Object.entries(cases)) assert.ok(detectSheet(f), `corner squares not found: ${k}`);
});
