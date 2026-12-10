import {useCallback,useEffect,useRef,useState} from "react";
import {Download,Settings} from "lucide-react";
import {api} from "../../lib/api";
import type {DownloadInfo,DownloadRequest,DownloadTool,LibraryTask} from "../../types";
import {UrlInput} from "./UrlInput";
import {SourcePreview} from "./SourcePreview";
import {FormatSelector} from "./FormatSelector";
import {DownloadQueue} from "./DownloadQueue";
import "./download.css";
export function DownloadWorkspace({notify,onSettings,onOpenLibrary}:{notify:(message:string,error?:boolean)=>void;onSettings:()=>void;onOpenLibrary:(audio:boolean)=>void}) {
 const [url,setUrl]=useState("");const [info,setInfo]=useState<DownloadInfo|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [tools,setTools]=useState<DownloadTool[]>([]);const [tasks,setTasks]=useState<LibraryTask[]>([]);const [pending,setPending]=useState<string|null>(null);
 const [request,setRequest]=useState<DownloadRequest>({url:"",format:"best",quality:"best",audioOnly:false,subtitles:false,outputMode:"library"});const [playlist,setPlaylist]=useState<Set<string>>(new Set());const [playlistFilter,setPlaylistFilter]=useState("");const [batchOpen,setBatchOpen]=useState(false);const [batchText,setBatchText]=useState("");const [cleaning,setCleaning]=useState(false);
 const library=useRef("");const mounted=useRef(true);const version=useRef(0);const mutation=useRef(false);const reading=useRef(false);
 const refreshTasks=useCallback(async()=>{if(reading.current)return;reading.current=true;try{const values=await api.listDownloadTasks();if(mounted.current)setTasks(values);}catch(err){if(mounted.current)setError(`读取下载队列失败：${String(err)}`);}finally{reading.current=false;}},[]);
 useEffect(()=>{mounted.current=true;let active=true;void Promise.all([api.getDownloadSettings(),api.getDownloadTools(),api.getWorkspaceContext("downloader")]).then(([settings,toolStatus,context])=>{if(!active)return;setRequest(value=>({...value,quality:settings.defaultQuality}));setTools(toolStatus);library.current=context.libraryId;}).catch(err=>{if(active)setError(String(err));});
  void refreshTasks();
  const onTaskEvent=()=>void refreshTasks();
  window.addEventListener("library-task-started",onTaskEvent);window.addEventListener("library-task-completed",onTaskEvent);
  return()=>{active=false;mounted.current=false;version.current++;window.removeEventListener("library-task-started",onTaskEvent);window.removeEventListener("library-task-completed",onTaskEvent);};},[refreshTasks]);
 const hasActiveTasks=tasks.some(task=>task.status==="queued"||task.status==="running");
 useEffect(()=>{if(!hasActiveTasks)return;const timer=window.setInterval(()=>void refreshTasks(),2000);return()=>window.clearInterval(timer);},[hasActiveTasks,refreshTasks]);
 const parse=async()=>{if(busy)return;const current=++version.current;setBusy(true);setError("");setInfo(null);try{const value=await api.resolveDownload(url.trim());if(mounted.current&&version.current===current){setInfo(value);setPlaylist(new Set());setPlaylistFilter("");setRequest(previous=>({...previous,url:value.url,format:"best"}));}}catch(err){if(mounted.current&&version.current===current)setError(String(err));}finally{if(mounted.current&&version.current===current)setBusy(false);}};
 const enqueue=async()=>{if(mutation.current||!info||!library.current)return;mutation.current=true;setBusy(true);setError("");try{const urls=info.entries.length?info.entries.filter(item=>playlist.has(item.url)).map(item=>item.url):[info.url];if(!urls.length)throw new Error("请选择播放列表条目");for(const target of urls){await api.startLibraryTask({kind:"download",request:{...request,url:target}},library.current);}window.dispatchEvent(new Event("library-task-started"));if(mounted.current){setTasks(await api.listDownloadTasks());notify(`已加入 ${urls.length} 项下载任务`);}}catch(err){if(mounted.current)setError(String(err));}finally{mutation.current=false;if(mounted.current)setBusy(false);}};
 const enqueueBatch=async()=>{
   if(mutation.current||!library.current)return;
   const urls=[...new Set(batchText.split(/\r?\n/).map(line=>line.trim()).filter(line=>/^https?:\/\//i.test(line)))];
   if(!urls.length){setError("每行请输入一个完整的 HTTP/HTTPS 链接");return;}
   mutation.current=true;setBusy(true);setError("");
   try{
     for(const target of urls){await api.startLibraryTask({kind:"download",request:{...request,url:target,format:"best"}},library.current);}
     window.dispatchEvent(new Event("library-task-started"));
     if(mounted.current){setTasks(await api.listDownloadTasks());setBatchText("");setBatchOpen(false);notify(`已批量加入 ${urls.length} 项下载任务`);}
   }catch(err){if(mounted.current)setError(String(err));}
   finally{mutation.current=false;if(mounted.current)setBusy(false);}
 };
 const cleanTemp=async()=>{
   if(cleaning||typeof api.cleanDownloadTempWorkspace!=="function")return;
   setCleaning(true);
   try{
     const report=await api.cleanDownloadTempWorkspace();
     const mb=(report.freedBytes/1048576).toFixed(1);
     notify(report.removedDirs?`已清理 ${report.removedDirs} 个临时下载目录，释放 ${mb} MB`:"暂无可清理的已完成临时下载缓存");
   }catch(err){notify(`清理失败：${String(err)}`,true);}
   finally{if(mounted.current)setCleaning(false);}
 };
 const action=async(task:LibraryTask,kind:"pause"|"resume"|"cancel"|"open")=>{if(mutation.current)return;mutation.current=true;setPending(task.id);try{if(kind==="pause")await api.pauseDownloadTask(task.id);else if(kind==="resume")await api.resumeDownloadTask(task.id);else if(kind==="cancel")await api.cancelLibraryTask(task.id);else await api.openDownloadOutput(task.id);window.dispatchEvent(new Event("library-task-started"));if(mounted.current)setTasks(await api.listDownloadTasks());}catch(err){notify(String(err),true);}finally{mutation.current=false;if(mounted.current)setPending(null);}};
 const ready=tools.length===4&&tools.every(tool=>tool.ready);
 const visibleEntries=info?.entries.filter(item=>!playlistFilter.trim()||item.title.toLowerCase().includes(playlistFilter.trim().toLowerCase()))??[];
 return <section className="download-workspace" aria-label="下载中心"><header className="download-heading"><div><span className="eyebrow">DOWNLOAD CENTER</span><h1><Download size={25} aria-hidden="true"/>下载中心</h1><p>链接解析 → 后台下载 → 校验 → 自动收录到媒体库</p></div><div className="download-actions"><button type="button" className="secondary-button" onClick={()=>setBatchOpen(v=>!v)}>{batchOpen?"收起批量链接":"批量粘贴链接"}</button><button type="button" className="secondary-button" disabled={cleaning} onClick={()=>void cleanTemp()}>{cleaning?"清理中…":"清理临时缓存"}</button><button className="secondary-button" onClick={onSettings}><Settings size={16} aria-hidden="true"/>下载设置</button></div></header><UrlInput url={url} busy={busy} onChange={value=>{version.current++;setUrl(value);setInfo(null);}} onParse={()=>void parse()}/>{batchOpen&&<div className="download-batch-box" style={{display:"grid",gap:8,padding:12,borderRadius:10,border:"1px solid var(--border)",background:"rgba(255,255,255,0.02)"}}><label>批量链接（每行一条，使用当前默认清晰度直接入队）<textarea rows={4} value={batchText} onChange={e=>setBatchText(e.target.value)} placeholder={"https://www.youtube.com/watch?v=...\nhttps://www.bilibili.com/video/..."}/></label><div className="download-actions"><button type="button" className="primary-button" disabled={busy||!ready||!batchText.trim()} onClick={()=>void enqueueBatch()}>批量加入下载队列</button></div></div>}{error&&<p className="download-error" role="alert">{error}</p>}<div className="download-tools" aria-label="下载工具状态">{tools.length?tools.map(tool=><span key={tool.name} title={tool.version||tool.message}>{tool.name} · {tool.ready?"可用":"不可用"}</span>):<span role="status">正在检测下载组件…</span>}</div>{!ready&&tools.length>0&&<p>组件缺失时不会开始下载，请打开设置检查安装。</p>}{info&&<><SourcePreview info={info}/><FormatSelector info={info} request={request} onChange={setRequest}/>{info.entries.length>0&&<section className="download-playlist"><h2>播放列表 ({visibleEntries.length}/{info.entries.length})</h2><div className="download-actions"><input type="search" aria-label="筛选播放列表" value={playlistFilter} onChange={e=>setPlaylistFilter(e.target.value)} placeholder="按标题关键词筛选"/><button className="secondary-button" onClick={()=>setPlaylist(new Set(visibleEntries.map(item=>item.url)))}>选择当前可见</button><button className="secondary-button" onClick={()=>setPlaylist(new Set())}>清空选择</button></div>{visibleEntries.map((item,index)=><label key={`${item.url}-${index}`}><input type="checkbox" checked={playlist.has(item.url)} onChange={event=>setPlaylist(previous=>{const next=new Set(previous);if(event.target.checked)next.add(item.url);else next.delete(item.url);return next;})}/>{item.title}</label>)}</section>}<button className="primary-button" disabled={busy||!ready||(!!info.entries.length&&!playlist.size)} onClick={()=>void enqueue()}>加入下载队列</button></>}<DownloadQueue tasks={tasks} pending={pending} onAction={(task,kind)=>void action(task,kind)} onOpenLibrary={onOpenLibrary}/></section>;
}
