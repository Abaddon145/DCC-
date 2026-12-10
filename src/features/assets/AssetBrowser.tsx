import {useEffect,useMemo,useState} from "react";
import {ImportTaskMap,importTask} from "../../components/ImportTaskMap";
import {open} from "@tauri-apps/plugin-dialog";
import {api} from "../../lib/api";
import {LoadFeedback,ReadFailure} from "../../components/LoadFeedback";
import type {LibraryTask,ProjectSummary} from "../../types";
import {AssetCard,typeNames} from "./AssetCard";
import {AssetDetail} from "./AssetDetail";
import {coreApi} from "./api";
import {PromptEditor} from "../intelligence/prompt/PromptEditor";
import {ShotPanel} from "../intelligence/shot/ShotPanel";
import type {Asset,CoreOrigin,Page,ScanRow,ScanSummary,ImportReport,SemanticSearchStatus} from "./types";
import "./assets.css";
export {AssetScope} from "./AssetScope";
export interface AssetBrowserProps {libraryId:string;locale:string;notify:(message:string,error?:boolean)=>void;onOpenOrigin:(origin:CoreOrigin,type:string)=>void;onOpenNote?:(id:string)=>void;onOpenProject?:(id:string)=>void}
export function AssetBrowser(props:AssetBrowserProps){
 const [creating,setCreating]=useState<string|null>(null),[promptDirty,setPromptDirty]=useState(false),[discardPrompt,setDiscardPrompt]=useState(false);
 const closePrompt=()=>promptDirty?setDiscardPrompt(true):setCreating(null);
 useEffect(()=>{if(creating!==props.libraryId&&creating!==`${props.libraryId}:shot`)return;const key=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();discardPrompt?setDiscardPrompt(false):closePrompt();}};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);},[creating,props.libraryId,promptDirty,discardPrompt]);
 const [projects,setProjects]=useState<ProjectSummary[]>([]),[projectId,setProjectId]=useState("");
 useEffect(()=>{let active=true;setProjects([]);setProjectId("");void api.listProjects(true).then(items=>{if(active)setProjects(items);}).catch(()=>{});return()=>{active=false;};},[props.libraryId]);
 const [query,setQuery]=useState(""),[type,setType]=useState(""),[source,setSource]=useState(""),[sortMode,setSortMode]=useState<"updated"|"name"|"created">("updated"),[viewMode,setViewMode]=useState<"grid"|"list">("grid"),[multiSelect,setMultiSelect]=useState(false),[checkedIds,setCheckedIds]=useState<Set<string>>(new Set()),[batchProjectId,setBatchProjectId]=useState(""),[batchBusy,setBatchBusy]=useState(false),[semanticMode,setSemanticMode]=useState(false),[semanticStatus,setSemanticStatus]=useState<SemanticSearchStatus|null>(null),[indexing,setIndexing]=useState(false),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[page,setPage]=useState<{libraryId:string;data:Page<Asset>}|null>(null),[loading,setLoading]=useState(true),[failed,setFailed]=useState(false),[selected,setSelected]=useState<{libraryId:string;id:string}|null>(null),[showImport,setShowImport]=useState(false);
 useEffect(()=>{
   let active=true;
   if(typeof coreApi.semanticStatus!=="function")return;
   void coreApi.semanticStatus(props.libraryId,props.locale).then(st=>{if(active)setSemanticStatus(st);}).catch(()=>{if(active)setSemanticStatus(null);});
   return()=>{active=false;};
 },[props.libraryId,props.locale,revision]);
 useEffect(()=>{
   let active=true;setLoading(true);setFailed(false);
   const useSemantic=semanticMode&&Boolean(query.trim())&&Boolean(semanticStatus?.configured)&&typeof coreApi.semanticSearch==="function";
   const req={query,assetType:type||null,source:source||null,projectId:projectId||null,locale:props.locale,offset,limit:80};
   const timeout=setTimeout(()=>void (useSemantic?coreApi.semanticSearch(props.libraryId,req):coreApi.search(props.libraryId,req)).then(data=>{if(active)setPage({libraryId:props.libraryId,data});}).catch(()=>{if(active)setFailed(true);}).finally(()=>{if(active)setLoading(false);}),150);
   return()=>{active=false;clearTimeout(timeout);};
 },[props.libraryId,props.locale,query,type,source,projectId,offset,revision,semanticMode,semanticStatus?.configured]);
 const data=page?.libraryId===props.libraryId?page.data:null;
 const sortedItems=useMemo(()=>{
   if(!data?.items)return [];
   if(semanticMode&&query.trim())return data.items;
   if(sortMode==="name")return [...data.items].sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
   if(sortMode==="created")return [...data.items].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
   return data.items;
 },[data?.items,sortMode,semanticMode,query]);
 const runEmbeddingIndex=async()=>{
   if(indexing||typeof coreApi.indexEmbeddings!=="function")return;
   setIndexing(true);
   try{
     const report=await coreApi.indexEmbeddings(props.libraryId,props.locale,48);
     props.notify(`已完成 ${report.indexed} 项向量索引（剩余 ${report.remaining} 项）`);
     setRevision(r=>r+1);
   }catch(e){props.notify(`构建向量索引失败：${String(e)}`,true);}
   finally{setIndexing(false);}
 };
 const pick=(id:string)=>{
   if(multiSelect){
     setCheckedIds(prev=>{const next=new Set(prev);next.has(id)?next.delete(id):next.add(id);return next;});
     return;
   }
   setSelected({libraryId:props.libraryId,id});
 };
 const batchLinkProject=async()=>{
   if(!batchProjectId||!checkedIds.size||batchBusy)return;
   setBatchBusy(true);
   let linked=0;
   try{
     for(const id of checkedIds){
       await coreApi.project(props.libraryId,id,batchProjectId,true);
       linked+=1;
     }
     props.notify(`已将 ${linked} 项资产批量关联到所选项目`);
     setCheckedIds(new Set());setBatchProjectId("");setRevision(r=>r+1);
   }catch(e){props.notify(`批量关联失败：${String(e)}`,true);}
   finally{setBatchBusy(false);}
 };
 const projectFilter=<label>关联项目<select value={projectId} onChange={e=>{setProjectId(e.target.value);setOffset(0);}}><option value="">全部项目</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>;
 return <section className="core-browser"><header className="library-header"><div><span className="eyebrow">ASSET CORE</span><h1>全部资产</h1><p>{data?`${data.total.toLocaleString()} 项资产 · 原有素材与媒体入口保留`:"正在读取当前素材库"}</p></div><div className="core-actions"><button type="button" className={multiSelect?"secondary-button active":"secondary-button"} onClick={()=>{setMultiSelect(v=>!v);setCheckedIds(new Set());}}>{multiSelect?"退出多选":"多选批量"}</button><button onClick={()=>{setCreating(props.libraryId);setPromptDirty(false);setDiscardPrompt(false);setSelected(null);}}>新建 Prompt</button><button onClick={()=>{setCreating(`${props.libraryId}:shot`);setPromptDirty(false);setDiscardPrompt(false);setSelected(null);}}>登记 Shot</button><button className="primary-button" title={importTask("scan").summary} aria-expanded={showImport} onClick={()=>setShowImport(v=>!v)}>扫描 / 导入文件</button></div></header>{showImport&&<CoreImportPanel libraryId={props.libraryId} onChanged={()=>setRevision(r=>r+1)} onOpen={pick} notify={props.notify}/>}<div className="core-filters"><label>搜索全部资产<input type="search" value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}} placeholder="名称、描述、标签、Prompt、来源或项目"/></label><label>资产类型<select value={type} onChange={e=>{setType(e.target.value);setOffset(0);}}><option value="">全部类型</option>{Object.entries(typeNames).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label><label>来源筛选<select value={source} onChange={e=>{setSource(e.target.value);setOffset(0);}}><option value="">全部来源</option>{["local","fab","youtube","pinterest","web","other"].map(s=><option key={s}>{s}</option>)}</select></label>{projectFilter}<label>排序<select aria-label="全部资产排序" value={sortMode} onChange={e=>setSortMode(e.target.value as "updated"|"name"|"created")}><option value="updated">最近更新</option><option value="created">创建时间</option><option value="name">名称 A-Z</option></select></label><button type="button" onClick={()=>setViewMode(m=>m==="grid"?"list":"grid")}>{viewMode==="grid"?"列表视图":"网格视图"}</button>{semanticStatus?.configured&&<><label style={{display:"inline-flex",alignItems:"center",gap:5}}><input type="checkbox" checked={semanticMode} onChange={e=>{setSemanticMode(e.target.checked);setOffset(0);}}/>语义混合检索 ({semanticStatus.indexedAssets}/{semanticStatus.totalAssets})</label><button type="button" disabled={indexing} onClick={()=>void runEmbeddingIndex()}>{indexing?"正在索引…":"更新向量索引"}</button></>}</div>{multiSelect&&<div className="studio-floating-batch" style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}><strong>已选 {checkedIds.size} 项</strong><button type="button" className="secondary-button" style={{height:28,fontSize:12}} onClick={()=>setCheckedIds(new Set(sortedItems.map(i=>i.id)))}>全选本页</button><button type="button" className="secondary-button" style={{height:28,fontSize:12}} onClick={()=>setCheckedIds(new Set())}>清空</button><select aria-label="批量关联项目" value={batchProjectId} onChange={e=>setBatchProjectId(e.target.value)} style={{height:28,borderRadius:6,background:"var(--field)",color:"var(--text-primary)",border:"1px solid var(--border-light)"}}><option value="">选择目标项目…</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><button type="button" className="primary-button compact" disabled={!checkedIds.size||!batchProjectId||batchBusy} onClick={()=>void batchLinkProject()}>{batchBusy?"关联中…":"批量加入项目"}</button></div>}{loading&&<LoadFeedback label="正在检索全部资产…" skeleton/>}{failed&&<ReadFailure onRetry={()=>setRevision(r=>r+1)}/>}<div className={viewMode==="list"?"core-grid core-list-view":"core-grid"} style={viewMode==="list"?{gridTemplateColumns:"1fr"}:undefined} aria-busy={loading}>{sortedItems.map(asset=><div key={asset.id} style={checkedIds.has(asset.id)?{outline:"2px solid var(--accent)",borderRadius:11}:undefined}><AssetCard asset={asset} onOpen={()=>pick(asset.id)}/></div>)}</div>{!loading&&!failed&&!sortedItems.length&&<div className="empty-state">没有匹配资产。可以调整筛选或扫描导入本地文件。</div>}<footer className="core-pagination"><button disabled={loading||offset===0} onClick={()=>setOffset(Math.max(0,offset-80))}>上一页</button><span>{Math.floor(offset/80)+1} / {Math.max(1,Math.ceil((data?.total||0)/80))}</span><button disabled={loading||!data||offset+80>=data.total} onClick={()=>setOffset(offset+80)}>下一页</button></footer>{selected?.libraryId===props.libraryId&&<AssetDetail key={`${props.libraryId}:${selected.id}`} {...props} assetId={selected.id} onSelect={pick} onClose={()=>setSelected(null)} onChanged={()=>setRevision(r=>r+1)}/>}{(creating===props.libraryId||creating===`${props.libraryId}:shot`)&&<><button className="core-detail-backdrop" aria-label="关闭 Prompt 背景" onClick={closePrompt}/><aside className="core-detail" role="dialog" aria-modal="true" aria-label={creating===props.libraryId?"新建 Prompt":"登记 Shot"}><header><h2>{creating===props.libraryId?"新建 Prompt":"登记 Shot"}</h2><button autoFocus aria-label={creating===props.libraryId?"关闭新建 Prompt":"关闭登记 Shot"} onClick={closePrompt}>关闭</button></header><div className="core-detail-scroll">{creating===props.libraryId?<PromptEditor key={props.libraryId} libraryId={props.libraryId} onDirty={setPromptDirty} onSaved={id=>{setCreating(null);setPromptDirty(false);setRevision(r=>r+1);pick(id);}}/>:<ShotPanel key={props.libraryId} libraryId={props.libraryId} onDirty={setPromptDirty} onSaved={id=>{setCreating(null);setPromptDirty(false);setRevision(r=>r+1);pick(id);}}/>}{discardPrompt&&<div role="alertdialog" aria-label="未保存的 Prompt"><p>当前资产还未保存。是否放弃草稿？</p><button onClick={()=>{setDiscardPrompt(false);setCreating(null);setPromptDirty(false);}}>放弃修改并关闭</button><button onClick={()=>setDiscardPrompt(false)}>继续编辑</button></div>}</div></aside></>}</section>;
}
function CoreImportPanel({libraryId,onChanged,onOpen,notify}:{libraryId:string;onChanged:()=>void;onOpen:(id:string)=>void;notify:AssetBrowserProps["notify"]}){
 const [task,setTask]=useState<LibraryTask|null>(null),[working,setWorking]=useState(false),[error,setError]=useState(""),[scanPage,setScanPage]=useState<Page<ScanRow>|null>(null),[scanOffset,setScanOffset]=useState(0),[selection,setSelection]=useState(new Set<string>()),[projects,setProjects]=useState<ProjectSummary[]>([]),[project,setProject]=useState(""),[tags,setTags]=useState("");
 const taskRefId=task?.id;
 useEffect(()=>{let active=true;void api.listProjects().then(p=>{if(active)setProjects(p);}).catch(()=>{});return()=>{active=false;};},[libraryId]);
 useEffect(()=>{if(!taskRefId)return;let active=true,timeout:ReturnType<typeof setTimeout>;const poll=async()=>{try{const current=await api.getLibraryTask(taskRefId);if(!active)return;setTask(current);if(["queued","running"].includes(current.status))timeout=setTimeout(()=>void poll(),700);else {setWorking(false);onChanged();}}catch(e){if(active){setError(String(e));setWorking(false);}}};void poll();return()=>{active=false;clearTimeout(timeout);};},[taskRefId,libraryId]);
 useEffect(()=>{if(task?.payload.kind!=="assetScan"||!["completed","stopped"].includes(task.status))return;let active=true;void coreApi.scanPage(libraryId,task.id,scanOffset).then(data=>{if(active)setScanPage(data);}).catch(e=>{if(active)setError(String(e));});return()=>{active=false;};},[task?.id,task?.status,scanOffset,libraryId]);
 const start=async(payload:Parameters<typeof api.startLibraryTask>[0])=>{if(working)return;setError("");setWorking(true);try{const next=await api.startLibraryTask(payload,libraryId);setTask(next);window.dispatchEvent(new Event("library-task-started"));notify("已加入后台任务；可在任务中心取消或继续");}catch(e){setWorking(false);setError(String(e));}};
 const scan=async()=>{const folder=await open({directory:true,multiple:false,title:"选择扫描目录"});if(typeof folder==="string"){setScanPage(null);setScanOffset(0);setSelection(new Set());await start({kind:"assetScan",request:{root:folder}});}};
 const files=async()=>{const paths=await open({multiple:true,title:"导入本地图片、音频或视频",filters:[{name:"本阶段支持的媒体",extensions:["png","jpg","jpeg","webp","mp4","mov","mkv","webm","mp3","wav","flac"]}]});if(paths){await start({kind:"assetImport",request:{paths:Array.isArray(paths)?paths:[paths],tags:tags.split(/[;；]/).map(s=>s.trim()).filter(Boolean),projectId:project||null}});}};
 const report=task?.payload.kind==="assetImport"?task.result as ImportReport|null:null;
 const summary=task?.payload.kind==="assetScan"?task.result as ScanSummary|null:null;
 return <section className="core-import"><ImportTaskMap current="scan" initiallyOpen/><h2>扫描与导入</h2><p>扫描只生成清单；确认后复制原件，不移动源文件。模型等其他格式继续使用专属媒体库入口。</p><div className="core-filters"><label>导入标签<input value={tags} onChange={e=>setTags(e.target.value)} placeholder="分号分隔，不自动生成标签"/></label><label>导入项目<select value={project} onChange={e=>setProject(e.target.value)}><option value="">不关联项目</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div><div className="core-actions"><button disabled={working} onClick={()=>void scan()}>选择目录扫描</button><button disabled={working} onClick={()=>void files()}>选择文件导入</button>{working&&task&&<button onClick={()=>void api.cancelLibraryTask(task.id).catch(e=>setError(String(e)))}>取消任务</button>}</div>{error&&<p role="alert">{error}</p>}{working&&<div className="import-task-status" key={`${task?.status??""}:${task?.phase??""}`}><LoadFeedback label={`${task?.phase||"正在提交"} · ${task?.current||0} / ${task?.total||"…"}`}/></div>} {summary&&<p className="import-task-status" role="status">可导入 {summary.importable} · 重复 {summary.duplicate} · 不支持 {summary.unsupported} · 失败 {summary.failed}{summary.cancelled?" · 扫描已停止":""}</p>}{scanPage&&task?.payload.kind==="assetScan"&&<><div className="core-actions"><button disabled={working} onClick={()=>setSelection(previous=>new Set([...previous,...scanPage.items.filter(r=>r.status==="ready"||(project&&r.status==="duplicate"&&r.duplicateAssetId)).map(r=>r.id)]))}>选择当前页可导入项</button><button onClick={()=>setSelection(new Set())}>清空选择</button></div><div className="core-scan-rows">{scanPage.items.map(row=><div key={row.id} className="core-file-row"><label><input type="checkbox" checked={selection.has(row.id)} disabled={working||!(row.status==="ready"||(project&&row.status==="duplicate"&&row.duplicateAssetId))} onChange={e=>setSelection(previous=>{const next=new Set(previous);e.target.checked?next.add(row.id):next.delete(row.id);return next;})}/>{row.relativePath||row.path}<small>{row.status} · {row.message}</small></label>{row.duplicateAssetId&&<button onClick={()=>onOpen(row.duplicateAssetId!)}>打开现有资产</button>}</div>)}</div><div className="core-actions"><button disabled={scanOffset===0} onClick={()=>setScanOffset(Math.max(0,scanOffset-100))}>扫描上一页</button><span>{scanOffset+1}–{Math.min(scanPage.total,scanOffset+100)} / {scanPage.total}</span><button disabled={scanOffset+100>=scanPage.total} onClick={()=>setScanOffset(scanOffset+100)}>扫描下一页</button><button disabled={working||!selection.size} onClick={()=>void start({kind:"assetImport",request:{paths:[],scanTaskId:task.id,scanRowIds:[...selection],tags:tags.split(/[;；]/).map(s=>s.trim()).filter(Boolean),projectId:project||null}})}>确认导入 {selection.size} 项</button></div></>}{report&&<div className="import-task-status"><p role="status">已导入 {report.imported} · 重复 {report.skipped} · 失败 {report.failed}</p>{report.rows.slice(0,100).map((row,index)=><div key={index} className="core-file-row"><p>{row.path}<small>{row.message}</small></p>{(row.assetId||row.duplicateAssetId)&&<><button onClick={()=>onOpen((row.assetId||row.duplicateAssetId)!)}>打开{row.duplicateAssetId?"现有":"新"}资产</button>{row.duplicateAssetId&&<button disabled={!project} onClick={()=>void coreApi.project(libraryId,row.duplicateAssetId!,project,true).then(()=>notify("已建立项目引用，未复制文件")).catch(e=>setError(String(e)))}>引用到所选项目</button>}</>}</div>)}{report.rows.length>100&&<p>此处显示前 100 项；完整报告保留在任务中心。</p>}</div>}{task?.status==="failed"&&<p className="import-task-status" role="alert">{task.message} · 已完成文件保留，可在任务中心重试失败项。</p>}</section>;
}
