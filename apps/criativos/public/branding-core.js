export const defaultBranding={size:.24,margin:.035,x:1,y:1,background:'none'};
export function logoPlacement(iw,ih,w,h,settings={}){
 const {size,margin,x,y,background}={...defaultBranding,...settings};
 const gap=Math.round(Math.min(w,h)*margin),padding=background==='none'?0:Math.round(Math.min(w,h)*.015);
 const scale=Math.min(w*size/iw,h*.28/ih,(w-2*(gap+padding))/iw,(h-2*(gap+padding))/ih);
 const width=Math.max(1,Math.floor(iw*scale)),height=Math.max(1,Math.floor(ih*scale));
 const boxWidth=width+2*padding,boxHeight=height+2*padding;
 const left=Math.round(gap+(w-2*gap-boxWidth)*x),top=Math.round(gap+(h-2*gap-boxHeight)*y);
 return {left,top,width,height,padding,boxWidth,boxHeight};
}
