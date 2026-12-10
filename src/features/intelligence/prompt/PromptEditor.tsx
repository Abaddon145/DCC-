import {useEffect,useMemo,useRef,useState} from "react";
import {intelligenceApi} from "../api";
import {LoadFeedback} from "../../../components/LoadFeedback";
export interface PromptEditorProps {libraryId:string;assetId?:string;onSaved:(id:string)=>void;onDirty?:(dirty:boolean)=>void}
const STRUCTURED_FIELDS = [
  { key: "negativePrompt", label: "反向提示词", placeholder: "lowres, blurry, watermark..." },
  { key: "seed", label: "Seed 种子", placeholder: "如 42 或 -1" },
  { key: "steps", label: "步数 Steps", placeholder: "如 28" },
  { key: "cfgScale", label: "CFG 引导", placeholder: "如 7.5" },
  { key: "sampler", label: "采样器 Sampler", placeholder: "如 Euler a / DPM++ 2M" },
  { key: "resolution", label: "分辨率", placeholder: "如 1024x1024" },
] as const;
function parseParamObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* ignore invalid draft json while typing */ }
  return null;
}
export function PromptEditor({libraryId,assetId,onSaved,onDirty}:PromptEditorProps){
 const [form,setForm]=useState({name:"",description:"",content:"",model:"",parameters:"{}"}),[revision,setRevision]=useState<number|null>(null),[loading,setLoading]=useState(!!assetId),[busy,setBusy]=useState(false),[error,setError]=useState(""),[dirty,setDirty]=useState(false),[reload,setReload]=useState(0),[discard,setDiscard]=useState(false),[copied,setCopied]=useState(false);const active=useRef(false),saving=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 useEffect(()=>{let current=true;if(!assetId){setLoading(false);return;}setLoading(true);void intelligenceApi.getPrompt(libraryId,assetId).then(p=>{if(current){setForm({name:p.asset.name,description:p.asset.description,content:p.content,model:p.model,parameters:JSON.stringify(p.parameters,null,2)});setRevision(p.revision);setDirty(false);onDirty?.(false);setError("");}}).catch(e=>{if(current)setError(String(e));}).finally(()=>{if(current)setLoading(false);});return()=>{current=false;};},[libraryId,assetId,reload]);
 const parsedParams=useMemo(()=>parseParamObject(form.parameters),[form.parameters]);
 const change=(key:keyof typeof form,value:string)=>{setForm(f=>({...f,[key]:value}));setDirty(true);onDirty?.(true);setCopied(false);};
 const updateStructuredParam=(key:string,value:string)=>{
   const base=parseParamObject(form.parameters)||{};
   const next:Record<string,unknown>={...base};
   if(!value.trim()) delete next[key];
   else if((key==="seed"||key==="steps"||key==="cfgScale")&&Number.isFinite(Number(value.trim()))) next[key]=Number(value.trim());
   else next[key]=value;
   change("parameters",JSON.stringify(next,null,2));
 };
 const formatJson=()=>{
   const obj=parseParamObject(form.parameters);
   if(!obj){setError("参数 JSON 格式无效，无法格式化");return;}
   setError("");
   change("parameters",JSON.stringify(obj,null,2));
 };
 const save=async()=>{if(saving.current)return;setError("");let parameters:Record<string,unknown>;try{parameters=JSON.parse(form.parameters);if(!parameters||Array.isArray(parameters)||typeof parameters!=="object")throw Error("参数必须是 JSON 对象");}catch(e){setError(String(e));return;}saving.current=true;setBusy(true);try{const p=await intelligenceApi.upsertPrompt(libraryId,{...form,parameters,assetId:assetId||null,expectedRevision:revision});if(active.current){setRevision(p.revision);setDirty(false);onDirty?.(false);onSaved(p.asset.id);}}catch(e){if(active.current)setError(String(e));}finally{saving.current=false;if(active.current)setBusy(false);}};
 if(loading)return <LoadFeedback label="正在读取 Prompt…"/>;
 return <section className="intelligence-editor" aria-busy={busy}><h3>{assetId?"编辑 Prompt":"新建 Prompt"}</h3><p>记录创作内容与参数；输入、输出可在资产关系中关联。</p>{error&&<p role="alert">{error}</p>}<fieldset disabled={busy||!!assetId&&revision===null}><label>Prompt 名称<input maxLength={200} value={form.name} onChange={e=>change("name",e.target.value)}/></label><label>创作说明<textarea maxLength={10000} value={form.description} onChange={e=>change("description",e.target.value)}/></label><label>Prompt 内容<textarea className="prompt-content" maxLength={100000} value={form.content} onChange={e=>change("content",e.target.value)}/></label><label>模型记录<input maxLength={200} value={form.model} onChange={e=>change("model",e.target.value)}/></label><div className="prompt-structured-grid" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))",gap:8}}>{STRUCTURED_FIELDS.map(field=><label key={field.key}>{field.label}<input value={parsedParams&&parsedParams[field.key]!==undefined&&parsedParams[field.key]!==null?String(parsedParams[field.key]):""} placeholder={field.placeholder} onChange={e=>updateStructuredParam(field.key,e.target.value)}/></label>)}</div><label>参数 JSON<textarea value={form.parameters} onChange={e=>change("parameters",e.target.value)}/></label></fieldset><div className="core-actions"><button disabled={busy||!form.name.trim()||!!assetId&&revision===null} onClick={()=>void save()}>保存 Prompt</button><button type="button" disabled={busy} onClick={formatJson}>格式化 JSON</button><button onClick={()=>void navigator.clipboard.writeText(form.content).then(()=>setCopied(true)).catch(e=>setError(String(e)))}>复制内容</button>{assetId&&<button disabled={busy} onClick={()=>dirty?setDiscard(true):setReload(v=>v+1)}>重新读取 Prompt</button>}<span role="status">{copied?"已复制":busy?"正在保存…":dirty?"有未保存修改":"已保存"}</span></div>{discard&&<div role="alertdialog" aria-label="放弃当前草稿"><p>重新读取会放弃当前草稿，建议先复制内容。</p><button onClick={()=>{setDiscard(false);setReload(v=>v+1);}}>放弃草稿并读取</button><button onClick={()=>setDiscard(false)}>保留草稿</button></div>}</section>;
}
