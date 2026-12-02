import {useRef,useState} from 'react';
import {MatrixEmoticon} from './Avatar';
import {Icon} from './Icon';
import {packImages,type ImagePack} from './imagePacks';
import {emojiGroups} from './mediaEmojiGroups';

export function ReactionEmojiPicker({packs,onSelect,onBack,pressed,disabled,allowed}:{
 packs:ImagePack[];allowed?:string[];onSelect:(key:string)=>void;onBack:()=>void;pressed:(key:string)=>boolean;disabled:boolean;
}){
 const [query,setQuery]=useState('');
 const [active,setActive]=useState('');
 const scroll=useRef<HTMLDivElement>(null);
 const packSections=packs.flatMap((pack,index)=>{
   const items=packImages(pack,'emoticon').map(item=>({
    id:item.shortcode,key:item.url,name:item.name,search:item.name+' '+item.shortcode,custom:true,
   }));
   return items.length?[{id:'pack-'+index,name:pack.pack?.display_name??'Набор эмодзи',items}]:[];
 });
 const sections=allowed?[{id:"channel",name:"Реакции канала",items:allowed.map(key=>({id:key,key,name:key,search:key,custom:key.startsWith("mxc://")}))}]:[
  ...emojiGroups.map(group=>({id:group.id,name:group.name,items:group.items.map(item=>({
   id:item.emoji,key:item.emoji,name:item.name,search:item.name,custom:false,
  }))})),
  ...packSections,
 ];
 const term=query.trim().toLocaleLowerCase();
 const results=sections.map(section=>({...section,items:section.items.filter(item=>!term||item.search.toLocaleLowerCase().includes(term)||
  item.key===term||section.name.toLocaleLowerCase().includes(term))})).filter(section=>section.items.length);
 function jump(id:string){
  setQuery('');setActive(id);
  requestAnimationFrame(()=>{
   const list=scroll.current;
   const section=Array.from(list?.children??[]).find(child=>(child as HTMLElement).dataset.section===id) as HTMLElement|undefined;
   if(list&&section)list.scrollTop=section.offsetTop;
  });
 }
 return <section className="reaction-emoji-picker" aria-label="Выбор эмодзи для реакции">
  <div className="reaction-emoji-head">
   <button type="button" aria-label="Свернуть реакции" onClick={onBack}><Icon name="down" size={18}/></button>
   {!allowed&&packSections.length>0&&<div className="media-picker-jumps" aria-label="Наборы эмодзи">
    {packSections.map(section=><button type="button" key={section.id} title={section.name} aria-label={section.name}
     aria-current={!term&&active===section.id?'true':undefined} onClick={()=>jump(section.id)}>
     <MatrixEmoticon name="" mxc={section.items[0].key}/></button>)}
   </div>}
  </div>
  <label className="media-picker-search"><Icon name="search" size={17}/><input autoFocus type="search" aria-label="Поиск эмодзи"
   placeholder="Поиск эмодзи" maxLength={100} value={query} onChange={event=>{setQuery(event.target.value);if(scroll.current)scroll.current.scrollTop=0}}/></label>
  <div className="media-picker-scroll" ref={scroll}>
   {results.map(section=><section key={section.id} data-section={section.id}>
    <h3>{section.name}</h3>
    <div className="media-picker-grid emoji-grid">{section.items.map(item=><button type="button" key={item.id}
     aria-label={item.custom?item.name:`Реакция ${item.key}`} title={item.name} aria-pressed={pressed(item.key)}
     disabled={disabled} onClick={()=>onSelect(item.key)}>
      {item.custom?<MatrixEmoticon name="" mxc={item.key}/>:item.key}
    </button>)}</div>
   </section>)}
   {!results.length&&<p className="media-picker-status">Эмодзи не найдены</p>}
  </div>
 </section>;
}
