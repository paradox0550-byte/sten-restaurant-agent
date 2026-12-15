// Render locally. No receipt, name, or message body goes to an image provider.
import {deflateSync} from "node:zlib";
import {PRODUCT} from "../../../frontend/product-identity.js";
const glyphs={
 D:"1e11111111111e",U:"1111111111110e",M:"111b1515111111",I:"1f04040404041f",C:"0f10101010100f",H:"1111111f111111",A:"0e11111f111111",O:"0e11111111110e",
 Н:"1111111f111111",О:"0e11111111110e",В:"1e11111e11111e",А:"0e11111f111111",Я:"0f11110f050911",Р:"1e11111e101010",Б:"1f10101e11111e",Т:"1f040404040404",Е:"1f10101e10101f",К:"11121418141211",П:"1f111111111111",И:"11111315191111",З:"1e01010e01011e",Ч:"1111110f010101",С:"0f10101010100f",Д:"07090909091f11",Ь:"1010101e11111e",
 "0":"0e11131519110e","1":"040c040404040e","2":"0e11010204081f","3":"1e01010e01011e","4":"02060a121f0202","5":"1f10101e01011e","6":"0e10101e11110e","7":"1f010204080808","8":"0e11110e11110e","9":"0e11110f01010e",".":"00000000000606"
};
function chunk(key,data){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(key,4);data.copy(b,8);
 let crc=-1;for(const x of b.subarray(4,-4)){crc^=x;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 b.writeUInt32BE((~crc)>>>0,b.length-4);return b;
}
const stages={new:["НОВАЯ","Новая",[58,199,255]],in_progress:["В РАБОТЕ","В работе",[255,185,69]],review:["ПРОВЕРКА","На проверке",[184,129,255]],done:["ПРИНЯТО","Принято",[53,222,140]]};
export function taskCard(task,now=Date.now()){
 const {status,revision,id}=task;
 if(!Object.hasOwn(stages,status)||!Number.isSafeInteger(revision)||revision<0||revision>999999999||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(id)||!Number.isFinite(Date.parse(task.deadline)))throw Error("invalid_card");
 const [caption,label,accent]=stages[status],late=status!=="done"&&Date.parse(task.deadline)<now;
 const critical=task.priority==="critical"&&status!=="done",color=late||critical?[255,74,96]:accent;
 const w=768,h=340,stride=3*w+1,pixels=Buffer.alloc(stride*h);
 const put=(x,y,rgb)=>{const offset=y*stride+1+3*x;for(let c=0;c<3;c++)pixels[offset+c]=rgb[c];};
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const d=Math.min(x,y,w-x-1,h-y-1);
  put(x,y,d<4?color:color.map((v,i)=>[11,17,23][i]+v*(.14*Math.exp(-d/17)+.055*x/w)));
 }
 function type(text,x,y,size,ink){
  for(const ch of text){
   const rows=Buffer.from(glyphs[ch]||"","hex");
   for(let j=0;j<rows.length;j++)for(let i=0;i<5;i++)if(rows[j]&(16>>i))for(let v=0;v<size;v++)for(let u=0;u<size;u++)put(x+i*size+u,y+j*size+v,ink);
   x+=6*size;
  }
 }
 type(PRODUCT.workspace.toUpperCase(),42,37,5,[19,200,190]);type(caption,42,119,13,color);
 const date=new Date(Date.parse(task.deadline)+3*3600000).toISOString().slice(0,10).split("-").reverse().join(".");
 type("СРОК "+date,42,258,5,[226,237,251]);
 const step=Object.keys(stages).indexOf(status);
 for(let i=0;i<4;i++)for(let y=261;y<289;y++)for(let x=564+i*42;x<596+i*42;x++)put(x,y,i<=step?color:[48,64,80]);
 const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
 const image=Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",header),chunk("IDAT",deflateSync(pixels)),chunk("IEND",Buffer.alloc(0))]);
 const keyboard=[];
 if(status==="new"||status==="in_progress")keyboard.push([{text:status==="new"?"Принять в работу":"Передать на проверку",callback_data:"d1:"+(status==="new"?"start":"review")+":"+id+":"+revision}]);
 keyboard.push([{text:"Открыть задачу",url:"https://app.dumrauf.online/tasks#task-"+id+(/^[0-9a-f-]{36}$/.test(task.boardId)?"."+task.boardId:"")}]);
 return {image,markup:{inline_keyboard:keyboard},label:label+(late?" · Просрочено":"")+(critical?" · Критический приоритет":""),late};
}
