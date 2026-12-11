import {useRef,useState} from "react";
import {open} from "@tauri-apps/plugin-dialog";
import {api} from "../../lib/api";
import {ImportTaskMap,importTask} from "../../components/ImportTaskMap";
import {learningApi} from "./api";
import type {Series} from "./types";

export function LearningVideoImport({libraryId,series=[]}:{libraryId:string;series?:Series[]}) {
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(""),[error,setError]=useState("");
  const [seriesId,setSeriesId]=useState("");
  const running=useRef(false);
  const choose=async(folder=false)=>{
    if(running.current)return;running.current=true;setBusy(true);setStatus("");setError("");
    try{
      const selected=folder?await open({title:"选择教程文件夹",directory:true,multiple:false}):await open({title:"选择本地教程视频",multiple:true,filters:[{name:"视频",extensions:["mp4","webm","mov","mkv"]}]});
      if(!selected)return;
      const paths=Array.isArray(selected)?selected:[selected];
      if(paths.length>500)throw new Error("一次最多选择 500 个视频");
      let targetSeriesId=seriesId;
      if(folder&&seriesId==="__auto_folder__"){
        const folderName=paths[0].replace(/[\\/]+$/,"").split(/[\\/]/).pop()||"导入教程系列";
        const created=await learningApi.upsertSeries(libraryId,{name:folderName,description:"从本地教程文件夹自动建系列"});
        targetSeriesId=created.id;
      }
      const task=await api.startLibraryTask({kind:"learningMediaImport",request:{kind:"video",paths,folderId:null,tags:[],favorite:false,...(targetSeriesId&&targetSeriesId!=="__auto_folder__"?{seriesId:targetSeriesId}:{})}},libraryId);
      window.dispatchEvent(new Event("library-task-started"));
      setStatus(`已提交导入任务 ${task.id}；请在任务中心查看每个文件的结果。`);
    }catch(reason){setError(`未能提交导入：${String(reason)}`);}
    finally{running.current=false;setBusy(false);}
  };
  return <section aria-label="导入学习视频"><h3>导入本地教程</h3><ImportTaskMap current="learningVideo"/><p>选择的视频会作为新课程加入学习库，原文件不会被删除；已有素材需先确认归属。文件夹会包含子文件夹中的视频，一次最多 500 个；链接和其他素材库目录会跳过。</p><label>导入到系列<select aria-label="导入到系列" value={seriesId} disabled={busy} onChange={event=>setSeriesId(event.target.value)}><option value="">暂不加入系列</option><option value="__auto_folder__">导入文件夹时自动以文件夹名新建系列</option>{series.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label><p>导入教程文件夹时，可直接选择自动建系列，或在上方选择已有系列。</p><button type="button" className="primary-button" disabled={busy} title={importTask("learningVideo").summary} onClick={()=>void choose()}>导入本地教程…</button> <button type="button" className="secondary-button" disabled={busy} title={importTask("learningVideo").summary} onClick={()=>void choose(true)}>导入教程文件夹…</button>{status&&<p role="status">{status}</p>}{error&&<p role="alert">{error}</p>}</section>;
}
