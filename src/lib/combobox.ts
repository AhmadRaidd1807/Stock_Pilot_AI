export function comboPosition(rect:{left:number;top:number;bottom:number;width:number},viewport:{width:number;height:number;top?:number;left?:number}){
 const pad=8,gap=4,originTop=viewport.top??0,originLeft=viewport.left??0;
 const below=Math.max(0,originTop+viewport.height-rect.bottom-pad-gap),above=Math.max(0,rect.top-originTop-pad-gap);
 const down=below>=160||below>=above,maxHeight=Math.max(0,Math.min(300,down?below:above,viewport.height-pad*2));
 const width=Math.max(0,Math.min(rect.width,viewport.width-pad*2));
 const left=Math.max(originLeft+pad,Math.min(rect.left,originLeft+viewport.width-width-pad));
 const top=Math.max(originTop+pad,Math.min(down?rect.bottom+gap:rect.top-gap-maxHeight,originTop+viewport.height-pad-maxHeight));
 return {left,top,width,maxHeight};
}
