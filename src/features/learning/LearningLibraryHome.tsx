import {useEffect,useRef,useState} from "react";
import type {LibraryTask,Page} from "../../types";
import {learningApi} from "./api";
import {learningTime} from "./LearningControls";
import {LearningVideoImport} from "./LearningVideoImport";
import {HoverDismissDetails} from "../../components/HoverDismissDetails";
import {QuickCourseAnalysis} from "./QuickCourseAnalysis";
import {api,mediaLibraryFileUrl} from "../../lib/api";
import {importTask} from "../../components/ImportTaskMap";
import {ArrowUpDown,BookOpen,Brain,Edit3,Globe,Grid3X3,List,Play,ScanSearch,Sparkles,Trash2} from "lucide-react";
import {computeUniformFrameTimes,naturalSortStrings} from "./learningStudioUtils";
import {LearningUrlImport} from "./LearningUrlImport";
import {FlashcardReviewModal} from "./FlashcardReviewModal";
import {ensureLearningUrlCoordinatorStarted,getLearningUrlJobs,subscribeLearningUrlJobs} from "./learningUrlCoordinator";
import type {Course,Series,LearningCategory} from "./types";
import type {UnassignedLearningVideo} from "./api";
import "./learningLibraryHome.css";

function SeriesCover({name,fileId}:{name:string;fileId?:string|null}) {
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[fileId]);
  return <span className="learning-series-cover">{fileId&&!failed?<img src={mediaLibraryFileUrl(fileId)} alt={`${name}封面`} onError={()=>setFailed(true)} loading="lazy"/>:<><BookOpen size={28} aria-hidden="true"/><small>LEARNING SERIES</small></>}</span>;
}

export function LearningLibraryHome({libraryId,onOpen,onOrganize}:{libraryId:string;onOpen:(courseId:string,mediaId:string,positionMs?:number)=>void;onOrganize:()=>void}) {
  const [page,setPage]=useState<Page<Course>|null>(null),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[error,setError]=useState("");
  const [unassigned,setUnassigned]=useState<Page<UnassignedLearningVideo>|null>(null),[unassignedOffset,setUnassignedOffset]=useState(0),[unassignedError,setUnassignedError]=useState("");
  const [analysisCourse,setAnalysisCourse]=useState<Course|null>(null);
  const [urlImportOpen,setUrlImportOpen]=useState(false);
  const [flashcardsOpen,setFlashcardsOpen]=useState(false);
  const [dueFlashcards,setDueFlashcards]=useState(0);
  const refreshFlashcardStats=()=>{
    if(typeof learningApi.getFlashcardStats!=="function")return;
    void learningApi.getFlashcardStats(libraryId,null).then(s=>setDueFlashcards(s.dueNow)).catch(()=>{});
  };
  useEffect(()=>{refreshFlashcardStats();},[libraryId,revision]);
  const [activeUrlJobs,setActiveUrlJobs]=useState(()=>getLearningUrlJobs(libraryId).filter(j=>j.status==="downloading"||j.status==="creating_course").length);
  const [editingSeries,setEditingSeries]=useState<{name:string;description:string}|null>(null);
  useEffect(()=>{
    ensureLearningUrlCoordinatorStarted();
    const sync=()=>setActiveUrlJobs(getLearningUrlJobs(libraryId).filter(j=>j.status==="downloading"||j.status==="creating_course").length);
    sync();
    return subscribeLearningUrlJobs(sync);
  },[libraryId]);
  const [query,setQuery]=useState("");
  const [statusFilter,setStatusFilter]=useState<"all"|"in_progress"|"not_started"|"completed">("all");
  const [courseView,setCourseView]=useState<"cards"|"list">("cards");
  const [batchBusy,setBatchBusy]=useState(false);
  const [batchNotice,setBatchNotice]=useState("");
  const [newSeriesName,setNewSeriesName]=useState("");
  const [series,setSeries]=useState<Series[]|null>(null),[seriesId,setSeriesId]=useState(""),[seriesError,setSeriesError]=useState("");
  const [categories,setCategories]=useState<LearningCategory[]|null>(null),[categoryFilter,setCategoryFilter]=useState("all"),[categoryName,setCategoryName]=useState(""),[categoryError,setCategoryError]=useState(""),[categoryBusy,setCategoryBusy]=useState(false);
  const [categoryToDelete,setCategoryToDelete]=useState<LearningCategory|null>(null);
  const categoryOperation=useRef(false);
  const selectedSeries=series?.find(item=>item.id===seriesId);
  const visibleSeries=series?.filter(item=>(categoryFilter==="all"||(categoryFilter==="uncategorized"?!item.categoryId:item.categoryId===categoryFilter))&&(!query.trim()||item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))||[];
  const awaitingSeries=categoryFilter!=="all"&&!seriesId;
  const analysisRegion=useRef<HTMLElement|null>(null);
  useEffect(()=>{if(analysisCourse)analysisRegion.current?.scrollIntoView?.({block:"start",behavior:"smooth"});},[analysisCourse]);
  useEffect(()=>{let active=true;setSeriesError("");void learningApi.listSeries(libraryId).then(rows=>{if(active){setSeries(rows);setSeriesId(old=>rows.some(row=>row.id===old)?old:"");}}).catch(reason=>{if(active)setSeriesError(String(reason))});return()=>{active=false};},[libraryId,revision]);
  useEffect(()=>{let active=true;setCategories(null);setCategoryError("");void learningApi.listCategories(libraryId).then(rows=>{if(active){setCategories(rows);setCategoryFilter(old=>old==="all"||old==="uncategorized"||rows.some(row=>row.id===old)?old:"all");}}).catch(reason=>{if(active)setCategoryError(String(reason))});return()=>{active=false};},[libraryId,revision]);
  useEffect(()=>{let active=true;setPage(null);setError("");if(awaitingSeries||(seriesId&&!selectedSeries))return()=>{active=false};const load=seriesId||query.trim()?learningApi.searchCourses(libraryId,query,seriesId||null,offset,50):learningApi.listCourses(libraryId,offset,50);void load.then(value=>{if(active)setPage(value)}).catch(reason=>{if(active)setError(String(reason))});return()=>{active=false};},[libraryId,offset,revision,seriesId,selectedSeries,query,awaitingSeries]);
  useEffect(()=>{let active=true;setUnassigned(null);setUnassignedError("");void learningApi.listUnassignedVideos(libraryId,unassignedOffset,50).then(value=>{if(active)setUnassigned(value)}).catch(reason=>{if(active)setUnassignedError(String(reason))});return()=>{active=false};},[libraryId,unassignedOffset,revision]);
  useEffect(()=>{const refresh=(event:Event)=>{const task=(event as CustomEvent<LibraryTask>).detail;if(task?.libraryId===libraryId&&task.payload.kind==="learningMediaImport")setRevision(value=>value+1)};const membership=(event:Event)=>{if((event as CustomEvent<{libraryId:string}>).detail?.libraryId===libraryId)setRevision(value=>value+1)};window.addEventListener("library-task-completed",refresh);window.addEventListener("learning-memberships-changed",membership);return()=>{window.removeEventListener("library-task-completed",refresh);window.removeEventListener("learning-memberships-changed",membership)};},[libraryId]);
  const categoryAction=async(action:()=>Promise<void>)=>{if(categoryOperation.current)return;categoryOperation.current=true;setCategoryBusy(true);setCategoryError("");try{await action();setRevision(value=>value+1);}catch(reason){setCategoryError(String(reason));}finally{categoryOperation.current=false;setCategoryBusy(false);}};
  const addToSeries=(courseId:string,id:string)=>{const target=series?.find(item=>item.id===id);if(!target||target.orderedCourseIds.includes(courseId))return;void categoryAction(async()=>{const saved=await learningApi.setSeriesMembers(libraryId,target.id,target.revision,[...target.orderedCourseIds,courseId]);setSeries(rows=>rows?.map(row=>row.id===saved.id?saved:row)||[]);});};
  const batchCreateUnassigned=async()=>{
    if(!unassigned?.items.length||batchBusy)return;
    setBatchBusy(true);setBatchNotice("");
    let created=0;
    try{
      for(const item of unassigned.items){
        await learningApi.ensureCourse(libraryId,item.mediaId);
        created+=1;
      }
      setBatchNotice(`已为 ${created} 个视频一键建立课程`);
      setRevision(v=>v+1);
    }catch(reason){setBatchNotice(`批量建课中断（已完成 ${created} 个）：${String(reason)}`);}
    finally{setBatchBusy(false);}
  };
  const batchAnalyzeSeries=async()=>{
    if(!selectedSeries||!page?.items.length||batchBusy)return;
    setBatchBusy(true);setBatchNotice("");
    let queued=0,skipped=0;
    try{
      const preferred=await learningApi.getCourseAnalysisDefault(libraryId).catch(()=>"general");
      for(const course of page.items){
        try{
          const subs=await learningApi.listSubtitles(libraryId,course.id);
          const sub=[...subs].reverse().find(row=>row.cueCount>0);
          const frames=computeUniformFrameTimes(course.durationMs,3);
          if(!sub&&!frames.length){skipped+=1;continue;}
          const preview=await learningApi.prepareCourseAnalysis(libraryId,course.id,{subtitleId:sub?.id||null,frameTimesMs:frames,...(preferred==="general"?{}:{templateId:preferred})});
          await api.startLibraryTask({kind:"courseAnalysis",request:{courseId:course.id,previewId:preview.previewId,stage:"segments",autoSummary:true}},libraryId);
          queued+=1;
        }catch{skipped+=1;}
      }
      setBatchNotice(`已将本系列 ${queued} 门课程加入后台分析队列${skipped?`（跳过 ${skipped} 门）`:""}`);
    }finally{setBatchBusy(false);}
  };
  const naturalSortSelectedSeries=async()=>{
    if(!selectedSeries||!page?.items.length||batchBusy)return;
    setBatchBusy(true);setBatchNotice("");
    try{
      const byId=new Map(page.items.map(c=>[c.id,c.title]));
      const sortedIds=[...selectedSeries.orderedCourseIds].sort((a,b)=>naturalSortStrings(byId.get(a)||a,byId.get(b)||b));
      const saved=await learningApi.setSeriesMembers(libraryId,selectedSeries.id,selectedSeries.revision,sortedIds);
      setSeries(rows=>rows?.map(row=>row.id===saved.id?saved:row)||[]);
      setBatchNotice("已按自然序号（1 → 2 → 10）重新排列本系列课程");
      setRevision(v=>v+1);
    }catch(reason){setBatchNotice(`自然排序失败：${String(reason)}`);}
    finally{setBatchBusy(false);}
  };
  const openUnassignedVideo=async(mediaId:string)=>{
    if(batchBusy)return;
    setBatchBusy(true);
    try{
      const course=await learningApi.ensureCourse(libraryId,mediaId);
      setRevision(v=>v+1);
      onOpen(course.id,course.mediaId);
    }catch(reason){setBatchNotice(`建课失败：${String(reason)}`);}
    finally{setBatchBusy(false);}
  };
  const removeFromSelectedSeries=(courseId:string)=>{
    if(!selectedSeries)return;
    void categoryAction(async()=>{
      const saved=await learningApi.setSeriesMembers(libraryId,selectedSeries.id,selectedSeries.revision,selectedSeries.orderedCourseIds.filter(id=>id!==courseId));
      setSeries(rows=>rows?.map(row=>row.id===saved.id?saved:row)||[]);
      setBatchNotice("已将课程移出本系列（视频与进度保留）");
    });
  };
  const saveSeriesEdit=async()=>{
    if(!selectedSeries||!editingSeries||!editingSeries.name.trim())return;
    await categoryAction(async()=>{
      const saved=await learningApi.upsertSeries(libraryId,{id:selectedSeries.id,expectedRevision:selectedSeries.revision,name:editingSeries.name.trim(),description:editingSeries.description.trim()});
      setSeries(rows=>rows?.map(row=>row.id===saved.id?saved:row)||[]);
      setEditingSeries(null);
      setBatchNotice("系列信息已更新");
    });
  };
  const deleteSelectedSeries=()=>{
    if(!selectedSeries||!window.confirm(`确认删除系列“${selectedSeries.name}”？仅删除系列关系，课程与学习进度均会保留。`))return;
    void categoryAction(async()=>{
      await learningApi.deleteSeries(libraryId,selectedSeries.id,selectedSeries.revision);
      setSeriesId("");
      setEditingSeries(null);
      setBatchNotice("已删除系列");
    });
  };
  const seriesProgress=selectedSeries&&page?{
    done:page.items.filter(c=>c.completed).length,
    total:page.items.length,
    pct:page.items.length?Math.round(page.items.filter(c=>c.completed).length/page.items.length*100):0,
  }:null;
  const stats=page?{
    total:page.total,
    completed:page.items.filter(c=>c.completed).length,
    inProgress:page.items.filter(c=>!c.completed&&c.positionMs>0).length,
    rate:page.items.length?Math.round(page.items.filter(c=>c.completed).length/page.items.length*100):0,
  }:null;
  const filteredCourses=(page?.items||[]).filter(course=>{
    if(statusFilter==="completed")return course.completed;
    if(statusFilter==="in_progress")return !course.completed&&course.positionMs>0;
    if(statusFilter==="not_started")return !course.completed&&course.positionMs===0;
    return true;
  });
  return <div className="learning-home"><header className="learning-home-header"><div><span className="eyebrow">LEARNING LIBRARY</span><h1>学习库</h1><p>你的课程与学习进度，都在这里。</p></div><div className="learning-header-actions"><button type="button" className="secondary-button" onClick={()=>setFlashcardsOpen(true)} title="按 FSRS 遗忘曲线复习课程知识点闪卡"><Brain size={14}/>闪卡复习{dueFlashcards>0?` (${dueFlashcards})`:""}</button><button type="button" className="primary-button" onClick={()=>setUrlImportOpen(true)}><Globe size={14}/>{activeUrlJobs>0?`B 站 / YouTube (后台导入 ${activeUrlJobs})`:`＋ B 站 / YouTube 链接`}</button><HoverDismissDetails className="learning-import-menu" closeOnLeave={false}><summary className="secondary-button" title={importTask("learningVideo").summary}>＋ 导入教程</summary><LearningVideoImport libraryId={libraryId} series={series||[]}/></HoverDismissDetails><HoverDismissDetails className="learning-import-menu" closeOnLeave={false}><summary className="secondary-button">＋ 新建系列</summary><form className="learning-new-series" onSubmit={event=>{event.preventDefault();if(!newSeriesName.trim())return;void categoryAction(async()=>{await learningApi.upsertSeries(libraryId,{name:newSeriesName.trim(),description:""});setNewSeriesName("");});}}><label>新系列名称<input aria-label="新系列名称" maxLength={200} value={newSeriesName} onChange={event=>setNewSeriesName(event.target.value)}/></label><button type="submit" className="primary-button" disabled={categoryBusy||!newSeriesName.trim()}>创建系列</button></form></HoverDismissDetails><button type="button" className="secondary-button" title={importTask("learningMigrate").summary} onClick={onOrganize}>整理与迁入…</button></div></header>
    {urlImportOpen&&<LearningUrlImport libraryId={libraryId} series={series||[]} onClose={()=>setUrlImportOpen(false)} onCoursesReady={()=>setRevision(v=>v+1)} onOpenCourse={(cId,mId)=>onOpen(cId,mId)}/>}
    {flashcardsOpen&&<FlashcardReviewModal libraryId={libraryId} onClose={()=>setFlashcardsOpen(false)} onOpenCourse={(cId,mId,pos)=>onOpen(cId,mId,pos)} onStatsChanged={refreshFlashcardStats} notify={msg=>setBatchNotice(msg)}/>}
    <div className="learning-home-layout"><nav className="learning-sidebar" aria-label="学习库分类导航"><section aria-label="学习分类"><div className="learning-home-section-title"><h2>分类</h2>{categories&&<span>{categories.length}</span>}</div>{categoryError&&<p role="alert">分类操作失败：{categoryError}<button type="button" onClick={()=>setRevision(value=>value+1)}>重新读取</button></p>}<div className="learning-series-nav learning-category-nav" aria-label="选择学习分类"><button type="button" className="secondary-button" aria-pressed={categoryFilter==="all"} onClick={()=>{setCategoryFilter("all");setSeriesId("");setOffset(0);}}>全部分类</button><button type="button" className="secondary-button" aria-pressed={categoryFilter==="uncategorized"} onClick={()=>{setCategoryFilter("uncategorized");setSeriesId("");setOffset(0);}}>未分类{series&&` · ${series.filter(item=>!item.categoryId).length} 系列`}</button>{categories?.map(category=><button type="button" key={category.id} className="secondary-button" aria-pressed={categoryFilter===category.id} onClick={()=>{setCategoryFilter(category.id);setSeriesId("");setOffset(0);}}>{category.name}{series&&` · ${series.filter(item=>item.categoryId===category.id).length} 系列`}</button>)}</div>
      <details><summary>管理分类</summary><form onSubmit={event=>{event.preventDefault();if(!categories)return;void categoryAction(async()=>{const created=await learningApi.createCategory(libraryId,categoryName);setCategories(rows=>[...(rows||[]),created]);setCategoryName("");});}}><label>新分类名称<input aria-label="新分类名称" maxLength={100} value={categoryName} disabled={categoryBusy} onChange={event=>setCategoryName(event.target.value)}/></label><button type="submit" className="secondary-button" disabled={categoryBusy||!categories||!categoryName.trim()}>创建分类</button></form>{categories?.map(category=><div className="learning-category-row" key={category.id}><strong>{category.name}</strong><button type="button" className="secondary-button" disabled={categoryBusy} onClick={()=>{const name=window.prompt("修改分类名称",category.name);if(name?.trim())void categoryAction(async()=>{const saved=await learningApi.renameCategory(libraryId,category.id,category.revision,name);setCategories(rows=>rows?.map(row=>row.id===saved.id?saved:row)||[]);});}}>重命名</button><button type="button" className="secondary-button" disabled={categoryBusy} onClick={()=>setCategoryToDelete(category)}>删除分类</button></div>)}{categoryToDelete&&<div role="dialog" aria-label="删除分类确认"><p>删除分类“{categoryToDelete.name}”？系列将移至未分类，课程不会删除。</p><button type="button" disabled={categoryBusy} onClick={()=>setCategoryToDelete(null)}>取消删除</button><button type="button" disabled={categoryBusy} onClick={()=>void categoryAction(async()=>{await learningApi.deleteCategory(libraryId,categoryToDelete.id,categoryToDelete.revision);setCategoryToDelete(null);setCategoryFilter("all");setSeriesId("");setOffset(0);})}>确认删除分类</button></div>}</details>
    </section></nav><main className="learning-content">
    {stats&&!selectedSeries&&!query.trim()&&offset===0&&<section className="learning-stats-strip" aria-label="学习进度概览"><div><span>全部课程</span><strong>{stats.total}</strong></div><div><span>学习中</span><strong>{stats.inProgress}</strong></div><div><span>已完成</span><strong>{stats.completed}</strong></div><div><span>当前完成率</span><strong>{stats.rate}%</strong></div></section>}
    {!selectedSeries&&categoryFilter==="all"&&!query.trim()&&offset===0&&!!page?.items.some(course=>course.positionMs>0&&!course.completed)&&<section aria-label="继续学习"><div className="learning-home-section-title"><div><span className="learning-kicker">PICK UP WHERE YOU LEFT OFF</span><h2>继续学习</h2></div></div><div className="learning-continue-grid">{page.items.filter(course=>course.positionMs>0&&!course.completed).slice(0,3).map(course=><button key={course.id} type="button" className="learning-continue-card" onClick={()=>onOpen(course.id,course.mediaId)}><span className="learning-continue-art"><Play size={22} aria-hidden="true"/></span><strong>{course.title}</strong><small>已学习 {learningTime(course.positionMs)}{course.durationMs!=null?` / ${learningTime(course.durationMs)}`:""}</small>{course.durationMs!=null&&course.durationMs>0&&<progress value={Math.min(course.positionMs,course.durationMs)} max={course.durationMs} aria-label={`${course.title}进度`}/>}</button>)}</div></section>}
    {!selectedSeries&&<section aria-label="课程系列导航"><div className="learning-home-section-title"><div><span className="learning-kicker">YOUR COLLECTION</span><h2>课程系列</h2></div>{series&&<span>{visibleSeries.length} 个系列</span>}</div>{seriesError&&<p role="alert">读取系列失败：{seriesError}<button type="button" onClick={()=>setRevision(value=>value+1)}>重试</button></p>}{series&&visibleSeries.length===0&&<p className="learning-empty">暂无匹配系列。可新建系列或调整搜索条件。</p>}{series&&visibleSeries.length>0&&<div className="learning-series-nav learning-series-grid" aria-label="选择课程系列">{visibleSeries.map(item=><div className="learning-series-item" key={item.id}><button type="button" className="learning-series-card" aria-label={`${item.name} · ${item.orderedCourseIds.length} 课`} aria-pressed={seriesId===item.id} onClick={()=>{setPage(null);setSeriesId(item.id);setOffset(0);}}><SeriesCover name={item.name} fileId={item.coverFileId}/><strong>{item.name}</strong><span>{item.orderedCourseIds.length} 课</span></button><select aria-label={`${item.name}的分类`} disabled={categoryBusy||!categories} value={item.categoryId||""} onChange={event=>{const categoryId=event.target.value||null;void categoryAction(async()=>{const saved=await learningApi.assignSeriesCategory(libraryId,item.id,item.revision,categoryId);setSeries(rows=>rows?.map(row=>row.id===saved.id?saved:row)||[]);if(categoryFilter!=="all"&&(categoryFilter==="uncategorized"?!!categoryId:categoryId!==categoryFilter)){setSeriesId("");setOffset(0);}});}}><option value="">未分类</option>{categories?.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}</select></div>)}</div>}</section>}
    {selectedSeries&&<header className="learning-series-detail"><button type="button" className="secondary-button" onClick={()=>{setPage(null);setSeriesId("");setEditingSeries(null);setOffset(0);}}>返回系列列表</button><span className="learning-kicker">COURSE SERIES</span>
      {editingSeries?<form style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",marginTop:6}} onSubmit={e=>{e.preventDefault();void saveSeriesEdit();}}><input aria-label="编辑系列名称" maxLength={200} value={editingSeries.name} onChange={e=>setEditingSeries({...editingSeries,name:e.target.value})}/><input aria-label="编辑系列简介" maxLength={400} placeholder="系列简介（可选）" value={editingSeries.description} onChange={e=>setEditingSeries({...editingSeries,description:e.target.value})}/><button type="submit" className="primary-button" disabled={categoryBusy||!editingSeries.name.trim()}>保存</button><button type="button" className="secondary-button" onClick={()=>setEditingSeries(null)}>取消</button></form>:<><h2>{selectedSeries.name}</h2><p>{selectedSeries.description||"课程目录"} · {selectedSeries.orderedCourseIds.length} 课{seriesProgress&&seriesProgress.total>0?` · 已完成 ${seriesProgress.done}/${seriesProgress.total} 课 (${seriesProgress.pct}%)`:""}</p>{seriesProgress&&seriesProgress.total>0&&<progress value={seriesProgress.pct} max={100} aria-label={`${selectedSeries.name}系列完成进度`} style={{width:"100%",maxWidth:360,marginTop:4}}/>}</>}
      <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:8}}>{!!page?.items.length&&<><button type="button" className="primary-button" disabled={batchBusy} onClick={()=>void batchAnalyzeSeries()}><Sparkles size={14}/>{batchBusy?"正在排队…":"一键批量分析本系列"}</button><button type="button" className="secondary-button" disabled={batchBusy} onClick={()=>void naturalSortSelectedSeries()}><ArrowUpDown size={14}/>一键自然排序 (1→10)</button></>}<button type="button" className="secondary-button" disabled={categoryBusy} onClick={()=>setEditingSeries({name:selectedSeries.name,description:selectedSeries.description||""})}><Edit3 size={14}/>编辑系列</button><button type="button" className="secondary-button" disabled={categoryBusy} onClick={deleteSelectedSeries}><Trash2 size={14}/>删除系列</button></div></header>}
    {batchNotice&&<p role="status" className="learning-batch-notice">{batchNotice}</p>}
    {analysisCourse&&<section ref={analysisRegion} aria-label="快捷视频分析" onKeyDown={event=>{if(event.key==="Escape")setAnalysisCourse(null)}}><div className="learning-analysis-heading"><div><span className="learning-kicker">VIDEO ANALYSIS</span><h2>视频分析</h2><p>{analysisCourse.title}</p></div><button type="button" className="secondary-button" onClick={()=>setAnalysisCourse(null)}>关闭分析</button></div><QuickCourseAnalysis key={`${libraryId}:${analysisCourse.id}`} libraryId={libraryId} courseId={analysisCourse.id} courseTitle={analysisCourse.title} durationMs={analysisCourse.durationMs} canSeek onSeek={ms=>onOpen(analysisCourse.id,analysisCourse.mediaId,ms)}/></section>}
    <section aria-label="学习课程"><div className="learning-home-section-title"><h2>{selectedSeries?"课程目录":"最近更新的课程"}</h2>{page&&<span>{filteredCourses.length} / {page.total} 门课程</span>}</div>
      <div className="learning-course-toolbar">
        <label className="learning-course-search"><span>搜索课程或系列</span><input type="search" aria-label="搜索学习课程" maxLength={200} placeholder="搜索课程或系列名称" value={query} onChange={event=>{setQuery(event.target.value);setOffset(0);}}/></label>
        <div className="studio-segmented" role="group" aria-label="学习状态筛选">
          {([["all","全部"],["in_progress","学习中"],["not_started","未开始"],["completed","已完成"]] as const).map(([key,label])=><button key={key} type="button" className={statusFilter===key?"active":""} onClick={()=>setStatusFilter(key)}>{label}</button>)}
        </div>
        <div className="studio-segmented" role="group" aria-label="课程视图切换">
          <button type="button" className={courseView==="cards"?"active":""} aria-label="卡片视图" title="卡片视图" onClick={()=>setCourseView("cards")}><Grid3X3 size={14}/></button>
          <button type="button" className={courseView==="list"?"active":""} aria-label="紧凑列表视图" title="紧凑列表视图" onClick={()=>setCourseView("list")}><List size={14}/></button>
        </div>
      </div>
      {error&&<p role="alert">读取课程失败：{error}<button type="button" onClick={()=>setRevision(value=>value+1)}>重试</button></p>}
      {awaitingSeries&&<p>请选择本分类中的系列查看课程。</p>}{!page&&!error&&!awaitingSeries&&<p role="status">正在读取课程…</p>}
      {page&&filteredCourses.length===0&&<p>{query.trim()||statusFilter!=="all"?"没有找到匹配的课程。":selectedSeries?"此系列暂无课程。":"暂无课程。导入本地教程，或整理已有视频归属。"}</p>}
      {page&&filteredCourses.length>0&&<div className={courseView==="list"?"learning-home-list":"learning-home-cards"}>{filteredCourses.map(course=>{
        const percentage=course.durationMs&&course.durationMs>0?Math.min(100,Math.round(course.positionMs/course.durationMs*100)):null;
        return <article key={course.id} className={courseView==="list"?"learning-home-card is-compact-row":"learning-home-card"}><div className="learning-card-heading"><span className="learning-card-icon"><BookOpen size={18} aria-hidden="true"/></span><span>{course.completed?"已完成":course.positionMs>0?"学习中":"未开始"}</span></div><h3>{course.title}</h3><p>{course.completed?"已完成":`已学习 ${learningTime(course.positionMs)}`}{course.durationMs==null?" · 时长未知":` / ${learningTime(course.durationMs)}`}</p>{percentage!==null&&<><progress value={percentage} max={100} aria-label={`${course.title}学习进度`}/><small className="learning-card-progress">{percentage}% 已完成</small></>}<div className="learning-card-actions"><button type="button" className="secondary-button" aria-label={`继续学习 ${course.title}`} onClick={()=>onOpen(course.id,course.mediaId)}><Play size={14} aria-hidden="true"/>继续学习</button><button type="button" className="secondary-button" aria-label={`分析视频 ${course.title}`} onClick={()=>setAnalysisCourse(course)}><ScanSearch size={14} aria-hidden="true"/>分析视频</button>{selectedSeries&&<button type="button" className="secondary-button" aria-label={`移出系列 ${course.title}`} disabled={categoryBusy} onClick={()=>removeFromSelectedSeries(course.id)}>移出系列</button>}</div>{!!series?.length&&!selectedSeries&&courseView==="cards"&&<label>加入系列<select aria-label={`${course.title}加入系列`} value="" disabled={categoryBusy} onChange={event=>addToSeries(course.id,event.target.value)}><option value="">选择系列</option>{series.map(item=><option key={item.id} value={item.id} disabled={item.orderedCourseIds.includes(course.id)}>{item.name}{item.orderedCourseIds.includes(course.id)?" · 已加入":""}</option>)}</select></label>}</article>;
      })}</div>}
      {page&&page.total>50&&<nav aria-label="课程分页"><button type="button" disabled={offset===0} onClick={()=>setOffset(value=>Math.max(0,value-50))}>上一页</button><span>{offset+1}—{Math.min(offset+page.items.length,page.total)} / {page.total}</span><button type="button" disabled={offset+page.items.length>=page.total} onClick={()=>setOffset(value=>value+50)}>下一页</button></nav>}
    </section>
    {unassignedError&&<p role="alert">读取未建课视频失败：{unassignedError}<button type="button" onClick={()=>setRevision(value=>value+1)}>重试</button></p>}
    {unassigned&&unassigned.total>0&&<section aria-label="尚未建课的视频"><div className="learning-home-section-title"><h2>尚未建课的视频</h2><div style={{display:"flex",alignItems:"center",gap:10}}><span>{unassigned.total} 个视频</span><button type="button" className="secondary-button" style={{height:28,fontSize:12}} disabled={batchBusy} onClick={()=>void batchCreateUnassigned()}>{batchBusy?"建课中…":"一键全部建课"}</button></div></div><p>这些视频已加入学习库，尚未创建课程；不会自动写入零进度。</p><ul>{unassigned.items.map(item=><li key={item.mediaId} className="learning-unassigned-row"><div><strong>{item.name}</strong><p>尚未建课 · 进度未知</p></div><button type="button" className="secondary-button" style={{height:28,fontSize:12}} disabled={batchBusy} onClick={()=>void openUnassignedVideo(item.mediaId)}><Play size={12}/>建课并学习</button></li>)}</ul>{unassigned.total>50&&<nav aria-label="未建课视频分页"><button type="button" disabled={unassignedOffset===0} onClick={()=>setUnassignedOffset(value=>Math.max(0,value-50))}>上一页</button><span>{unassignedOffset+1}—{Math.min(unassignedOffset+unassigned.items.length,unassigned.total)} / {unassigned.total}</span><button type="button" disabled={unassignedOffset+unassigned.items.length>=unassigned.total} onClick={()=>setUnassignedOffset(value=>value+50)}>下一页</button></nav>}</section>}
  </main></div></div>;
}
