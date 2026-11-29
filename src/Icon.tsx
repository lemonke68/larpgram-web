import type {SVGProps} from "react";
import catalogue from './androidIcons.json';

export type IconName=keyof typeof catalogue|'archiveBox';
export function Icon({name,size=24}:{name:IconName;size?:number}){
 if(name==='archiveBox'){
  // https://lucide.dev/icons/archive-arrow-down
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24"
   fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
   <path d="M12 13v8"/>
   <path d="M20 8v11a2 2 0 01-2 2h-.343"/>
   <path d="M4 8v11a2 2 0 002 2h.343"/>
   <path d="m9 18 3 3 3-3"/>
   <rect x={2} y={3} width={20} height={5} rx={1}/>
  </svg>;
 }
 const icon=catalogue[name];
 return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox={icon.viewBox} className={'mirror' in icon&&icon.mirror?'android-mirror':undefined}>
  {icon.nodes.map((path,index)=><path key={index} {...path as SVGProps<SVGPathElement>}/>)}
 </svg>;
}
