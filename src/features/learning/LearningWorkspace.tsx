import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {listen} from "@tauri-apps/api/event";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {ArrowLeft,Bot,Keyboard,Captions,ListVideo,NotebookPen,Pin,SkipForward,Sparkles} from "lucide-react";
import {WorkspacePanel} from "../../components/WorkspacePanel";
import {api} from "../../lib/api";
import {normalizePanel,persistPanels,setLayoutPanel,togglePanelFocus,type PanelLayout} from "../../lib/workspacePanels";
import {ContextMenu} from "../../components/ContextMenu";
import {LoadFeedback} from "../../components/LoadFeedback";
import {flushWorkspaceEdits,registerWorkspaceLeaveGuard} from "../../lib/noteSaveGuard";
import {useRequestGate} from "../../lib/workspace";
import {shortcutMatches} from "../../lib/personalization";
import {learningApi} from "./api";
import {defaultLearningBindings,learningBindingLabels,nativeBindings} from "./nativeBindings";
import {classifyVideoPointer,type VideoPointer} from "./playerInteraction";
import {NativeLearningSurface,hasLearningOverlay} from "./NativeLearningSurface";
import {LearningControls} from "./LearningControls";
import {TranscriptPanel} from "./TranscriptPanel";
import {LearningSeries} from "./LearningSeries";
import {QuickCourseAnalysis} from "./QuickCourseAnalysis";
import {StudyNotesPanel} from "./StudyNotesPanel";
import {CourseAiTutorPanel} from "./CourseAiTutorPanel";
import {clearLegacyCustomChapters,clearLegacyStudyNotes,loadCustomChapters,loadStudyNotes,saveCustomChapters,saveStudyNotes,type CustomChapterItem,type StudyNoteItem} from "./learningStudioUtils";
import {learningTime} from "./LearningControls";
import {ExcerptComposer} from "./ExcerptComposer";
import type {ExcerptReceipt,ExcerptSelection,TranscriptCue,PlaybackAction,PlaybackSnapshot,ScopedPlaybackEvent,NativePointerEvent} from "./types";
import "./LearningWorkspace.css";

export interface LearningWorkspaceProps {libraryId:string;courseId:string;projectId?:string;initialPositionMs?:number;sourceFingerprint?:string;backLabel?:string;onBack:()=>void;onOpenReceipt?:(receipt:ExcerptReceipt)=>void|Promise<void>;notify:(message:string,error?:boolean)=>void}
const seriesLimits={min:220,max:440,defaultWidth:300},detailLimits={min:260,max:560,defaultWidth:340};
const initialPanels=():PanelLayout=>({left:{mode:"closed",width:300,tab:"series"},right:{mode:"closed",width:340,tab:"transcript"},focusSnapshot:null});
function restoredPanels(raw:unknown):PanelLayout {
  const value=(raw&&typeof raw==="object"?raw:{}) as Record<string,unknown>;
  const fallback=initialPanels();
  const panels={left:normalizePanel(value.left,fallback.left,seriesLimits,["series"]),right:normalizePanel(value.right,fallback.right,detailLimits,["transcript","analysis","notes","tutor"]),focusSnapshot:null};
  return {...persistPanels(panels),focusSnapshot:null};
}
export function LearningWorkspace({libraryId,courseId:initialCourseId,projectId,initialPositionMs,sourceFingerprint,backLabel,onBack,onOpenReceipt,notify}:LearningWorkspaceProps){
  const [courseId,setCourseId]=useState(initialCourseId),[title,setTitle]=useState("学习视频"),[snapshot,setSnapshot]=useState<PlaybackSnapshot|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0),[leaving,setLeaving]=useState(false);
  const [focus,setFocus]=useState<"learning"|"editor">("learning"),[blocked,setBlocked]=useState(false),[composing,setComposing]=useState(false),[menu,setMenu]=useState<{x:number;y:number}|null>(null),[help,setHelp]=useState(false);
  const [selectedCues,setSelectedCues]=useState<{courseId:string;items:TranscriptCue[]}>({courseId,items:[]}),[excerpt,setExcerpt]=useState<ExcerptSelection|null>(null);
  useEffect(()=>{setExcerpt(null);},[libraryId,courseId]);
  const [panels,setPanels]=useState(initialPanels),[panelReady,setPanelReady]=useState(false),[panelError,setPanelError]=useState(""),[panelRead,setPanelRead]=useState(0);
  const panelRef=useRef(panels);panelRef.current=panels;
  const panelDirty=useRef(false),panelWrites=useRef(Promise.resolve());
  const panelScope=useRef<{libraryId:string;enabled:boolean;value:Record<string,unknown>}|null>(null);
  const changePanels=(change:(value:PanelLayout)=>PanelLayout)=>{panelDirty.current=true;setPanels(change);};
  useEffect(()=>{panelDirty.current=false;panelScope.current=null;setPanelReady(false);setPanelError("");setPanels(initialPanels());},[libraryId]);
  useEffect(()=>{
    let active=true;setPanelReady(false);setPanelError("");panelScope.current=null;
    void api.getWorkspaceContext("learning").then(context=>{
      if(!active)return;
      if(context.libraryId!==libraryId)throw new Error("素材库已切换，未恢复其他库的布局");
      const value=(context.value&&typeof context.value==="object"?context.value:{}) as Record<string,unknown>;
      panelScope.current={libraryId,enabled:context.enabled,value};
      if(!panelDirty.current)setPanels(restoredPanels(value.panels));
      setPanelReady(true);
    }).catch(reason=>{if(active)setPanelError(`布局读取失败：${String(reason)}；当前操作保留，尚未覆盖布局设置。`);});
    return()=>{active=false;};
  },[libraryId,panelRead]);
  const savePanels=useCallback((layout:PanelLayout)=>{
    const scope=panelScope.current;if(!scope?.enabled||scope.libraryId!==libraryId)return;
    const value={...scope.value,panels:persistPanels(layout)};
    panelWrites.current=panelWrites.current.then(async()=>{
      if(!await api.saveWorkspaceContext(libraryId,"learning",value))throw new Error("素材库已切换");
      if(panelScope.current===scope)setPanelError("");
    }).catch(reason=>{if(panelScope.current===scope)setPanelError(`布局保存失败：${String(reason)}；可重新读取后重试。`);});
  },[libraryId]);
  useEffect(()=>{if(!panelReady)return;const timer=window.setTimeout(()=>savePanels(panels),500);return()=>window.clearTimeout(timer);},[panels,panelReady,savePanels]);
  useEffect(()=>()=>{savePanels(panelRef.current);panelScope.current=null;},[savePanels]);
  const [completed,setCompleted]=useState(false);
  const [alwaysOnTop,setAlwaysOnTop]=useState(false);
  const [autoPlayNext,setAutoPlayNext]=useState(true);
  const [autoNextCountdown,setAutoNextCountdown]=useState<number|null>(null);
  const [loadedCues,setLoadedCues]=useState<TranscriptCue[]>([]);
  const [chapters,setChapters]=useState<{startMs:number;title:string}[]>([]);
  const [customChapters,setCustomChapters]=useState<CustomChapterItem[]>(()=>loadCustomChapters(libraryId,initialCourseId));
  const [studyNotes,setStudyNotes]=useState<StudyNoteItem[]>(()=>loadStudyNotes(libraryId,initialCourseId));
  const autoCompletedRef=useRef<string>("");
  const autoLoadedSubRef=useRef<string>("");
  useEffect(()=>{
    let active=true;
    setChapters([]);setLoadedCues([]);setAutoNextCountdown(null);
    const legacyChapters=loadCustomChapters(libraryId,courseId);
    const legacyNotes=loadStudyNotes(libraryId,courseId);
    setCustomChapters(legacyChapters);
    setStudyNotes(legacyNotes);
    if(typeof learningApi.listStudyNotes==="function"){
      void (async()=>{
        try{
          if(legacyNotes.length>0&&typeof learningApi.importLegacyStudyNotes==="function"){
            await learningApi.importLegacyStudyNotes(libraryId,courseId,legacyNotes.map(n=>({id:n.id,courseId,timeMs:n.timeMs,kind:n.kind,tag:n.tag,text:n.text,frameDataUrl:n.frameDataUrl??null,createdAt:n.createdAt})));
            clearLegacyStudyNotes(libraryId,courseId);
          }
          const rows=await learningApi.listStudyNotes(libraryId,courseId);
          if(active)setStudyNotes(rows.map(r=>({id:r.id,timeMs:r.timeMs,kind:r.kind,text:r.text,createdAt:r.createdAt,tag:r.tag,frameUrl:r.frameUrl??null})));
        }catch{}
      })();
    }
    if(typeof learningApi.listCustomChapters==="function"){
      void (async()=>{
        try{
          if(legacyChapters.length>0&&typeof learningApi.importLegacyCustomChapters==="function"){
            await learningApi.importLegacyCustomChapters(libraryId,courseId,legacyChapters.map(c=>({id:c.id,courseId,startMs:c.startMs,title:c.title})));
            clearLegacyCustomChapters(libraryId,courseId);
          }
          const rows=await learningApi.listCustomChapters(libraryId,courseId);
          if(active)setCustomChapters(rows.map(r=>({id:r.id,startMs:r.startMs,title:r.title})));
        }catch{}
      })();
    }
    return()=>{active=false;};
  },[libraryId,courseId]);
  const addStudyNote=useCallback((text:string,kind:"note"|"bookmark",timeMs:number,extra?:{tag?:StudyNoteItem["tag"];frameDataUrl?:string|null})=>{
    const tempId=`note-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
    const tag=extra?.tag||(kind==="bookmark"?"bookmark":"point");
    const createdAt=Date.now();
    if(typeof learningApi.upsertStudyNote==="function"){
      setStudyNotes(prev=>[...prev,{id:tempId,timeMs,kind,text,createdAt,tag,frameDataUrl:extra?.frameDataUrl??null}]);
      void learningApi.upsertStudyNote(libraryId,{id:tempId,courseId,timeMs,kind,tag,text,frameDataUrl:extra?.frameDataUrl??null,createdAt}).then(saved=>{
        setStudyNotes(prev=>prev.map(item=>item.id===tempId?{id:saved.id,timeMs:saved.timeMs,kind:saved.kind,text:saved.text,createdAt:saved.createdAt,tag:saved.tag,frameUrl:saved.frameUrl??null,frameDataUrl:extra?.frameDataUrl??null}:item));
      }).catch(()=>{});
      return;
    }
    setStudyNotes(prev=>{
      const next=[...prev,{id:tempId,timeMs,kind,text,createdAt,tag,frameDataUrl:extra?.frameDataUrl??null}];
      saveStudyNotes(libraryId,courseId,next);
      return next;
    });
  },[libraryId,courseId]);
  const updateStudyNote=useCallback((id:string,patch:Partial<Pick<StudyNoteItem,"text"|"tag">>)=>{
    setStudyNotes(prev=>{
      const next=prev.map(item=>item.id===id?{...item,...patch}:item);
      const updated=next.find(item=>item.id===id);
      if(typeof learningApi.upsertStudyNote==="function"&&updated){
        void learningApi.upsertStudyNote(libraryId,{id:updated.id,courseId,timeMs:updated.timeMs,kind:updated.kind,tag:updated.tag,text:updated.text,createdAt:updated.createdAt}).catch(()=>{});
      }else{
        saveStudyNotes(libraryId,courseId,next);
      }
      return next;
    });
  },[libraryId,courseId]);
  const deleteStudyNote=useCallback((id:string)=>{
    setStudyNotes(prev=>{
      const next=prev.filter(item=>item.id!==id);
      if(typeof learningApi.deleteStudyNote==="function"){
        void learningApi.deleteStudyNote(libraryId,id).catch(()=>{});
      }else{
        saveStudyNotes(libraryId,courseId,next);
      }
      return next;
    });
  },[libraryId,courseId]);
  const addCustomChapter=useCallback((titleText:string,startMs:number)=>{
    const id=`ch-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
    if(typeof learningApi.upsertCustomChapter==="function"){
      setCustomChapters(prev=>[...prev,{id,startMs,title:titleText}]);
      void learningApi.upsertCustomChapter(libraryId,{id,courseId,startMs,title:titleText}).catch(()=>{});
      return;
    }
    setCustomChapters(prev=>{
      const next=[...prev,{id,startMs,title:titleText}];
      saveCustomChapters(libraryId,courseId,next);
      return next;
    });
  },[libraryId,courseId]);
  const deleteCustomChapter=useCallback((id:string)=>{
    setCustomChapters(prev=>{
      const next=prev.filter(item=>item.id!==id);
      if(typeof learningApi.deleteCustomChapter==="function"){
        void learningApi.deleteCustomChapter(libraryId,id).catch(()=>{});
      }else{
        saveCustomChapters(libraryId,courseId,next);
      }
      return next;
    });
  },[libraryId,courseId]);
  const mergedChapters=useMemo(()=>[...chapters,...customChapters.map(c=>({startMs:c.startMs,title:c.title}))].sort((a,b)=>a.startMs-b.startMs),[chapters,customChapters]);
  const toggleAlwaysOnTop=useCallback(async()=>{
    const next=!alwaysOnTop;
    try{
      await getCurrentWindow().setAlwaysOnTop(next);
      setAlwaysOnTop(next);
      notify(next?"已开启置顶小窗，可悬浮在 UE / Blender 旁对照学习":"已取消窗口置顶");
    }catch{
      setAlwaysOnTop(next);
    }
  },[alwaysOnTop,notify]);
  useEffect(()=>()=>{try{void getCurrentWindow().setAlwaysOnTop(false).catch(()=>{});}catch{}},[]);
  const dropQuickBookmark=useCallback(()=>{
    const pos=Math.max(0,Math.floor(current.current?.positionMs??0));
    addStudyNote(`关键节点 @ ${learningTime(pos)}`,"bookmark",pos);
    notify(`已在 ${learningTime(pos)} 打点书签`);
  },[addStudyNote,notify]);
  const bookmarkRef=useRef(dropQuickBookmark);bookmarkRef.current=dropQuickBookmark;
  const seriesOrder=useRef<string[]>([]);
  useEffect(()=>{seriesOrder.current=[];},[libraryId]);
  const root=useRef<HTMLElement>(null),current=useRef(snapshot),busy=useRef(false),stopped=useRef(false),click=useRef<ReturnType<typeof setTimeout>|null>(null),queue=useRef(Promise.resolve());current.current=snapshot;
  const gate=useRequestGate(),adjacentGate=useRequestGate();
  const helpButton=useRef<HTMLButtonElement>(null),helpDialog=useRef<HTMLDivElement>(null);
  const start=useRef<{key:string;promise:Promise<PlaybackSnapshot>}|null>(null);
  const interaction=useRef({blocked,composing,focus});interaction.current={blocked,composing,focus};
  useEffect(()=>setCourseId(initialCourseId),[initialCourseId]);
  const accept=useCallback((value:PlaybackSnapshot)=>{current.current=value;setSnapshot(value);},[]);
  const control=useCallback((action:PlaybackAction|((value:PlaybackSnapshot)=>PlaybackAction))=>{
    const value=current.current;if(!value||!value.ready||stopped.current||busy.current)return;
    const sid=value.sessionId;
    queue.current=queue.current.then(async()=>{
      if(current.current?.sessionId!==sid||stopped.current)return;
      const command=typeof action==="function"?action(current.current):action;
      const next=await learningApi.controlPlayback(libraryId,sid,command);
      if(current.current?.sessionId===sid&&next.libraryId===libraryId&&next.courseId===courseId){accept(next);if(command.type==="completed")setCompleted(command.completed);}
    }).catch(reason=>{if(current.current?.sessionId===sid){setError(String(reason));notify(String(reason),true);}});
  },[libraryId,courseId,accept,notify,gate]);
  const initialSeek=useRef("");
  useEffect(()=>{
    if(!snapshot?.ready||courseId!==initialCourseId||initialPositionMs==null)return;
    const key=`${libraryId}:${courseId}:${snapshot.sessionId}:${initialPositionMs}`;
    if(initialSeek.current===key)return;
    initialSeek.current=key;
    control({type:"pause",paused:true});control({type:"seek",positionMs:initialPositionMs});
  },[snapshot?.ready,snapshot?.sessionId,libraryId,courseId,initialCourseId,initialPositionMs,control]);
  const stop=useCallback(async()=>{
    if(stopped.current)return;
    busy.current=true;setLeaving(true);if(click.current){clearTimeout(click.current);click.current=null;}
    try{
      await queue.current;
      const value=current.current||await start.current?.promise.catch(()=>null);
      if(value){
        if(value.fullscreen)await learningApi.controlPlayback(libraryId,value.sessionId,{type:"fullscreen",enabled:false});
        await learningApi.stopPlayback(libraryId,value.sessionId);
      }
      stopped.current=true;
    }finally{busy.current=false;setLeaving(false);}
  },[libraryId]);
  useEffect(()=>registerWorkspaceLeaveGuard(stop),[stop]);
  const back=async()=>{if(busy.current)return;setError("");try{await flushWorkspaceEdits();onBack();}catch(reason){setError(String(reason));}};
  const createExcerpt=()=>{
    const items=selectedCues.courseId===courseId?selectedCues.items:[];
    const value=current.current;
    const position=value?.ready&&value.libraryId===libraryId&&value.courseId===courseId&&value.durationMs!==null&&Number.isSafeInteger(value.positionMs)&&value.positionMs>=0&&value.positionMs<value.durationMs?value.positionMs:null;
    const frame=position!==null&&(!items.length||items.some(cue=>position>=cue.startMs&&position<cue.endMs))?position:null;
    setExcerpt({subtitleId:items[0]?.subtitleId||null,cueIds:items.map(cue=>cue.id),ranges:items.length||position===null?[]:[{startMs:position,endMs:position+1}],comment:"",frameTimeMs:frame});
  };
  const openExcerptReceipt=async(receipt:ExcerptReceipt)=>{
    if(busy.current)throw new Error("播放器正在处理退出，请稍后重试");
    if(!onOpenReceipt||(!receipt.noteId&&!receipt.boardId))throw new Error("无法定位保存目标，请在摘录记录中核对回执");
    await flushWorkspaceEdits();await onOpenReceipt(receipt);
  };
  const adjacent=async(delta:number)=>{
    if(busy.current)return;
    const ticket=adjacentGate.begin();
    try{
      const index=seriesOrder.current.indexOf(courseId);
      if(index>=0){const target=seriesOrder.current[index+delta];if(!target){notify(delta<0?"已经是系列第一课":"已经是系列最后一课");return;}await flushWorkspaceEdits();if(adjacentGate.isCurrent(ticket))setCourseId(target);return;}
      let previous:string|undefined,found=false,next:string|undefined;
      for(let offset=0;!next;){
        const page=await learningApi.listCourses(libraryId,offset,80);
        if(!adjacentGate.isCurrent(ticket))return;
        for(const course of page.items){if(found){next=course.id;break;}if(course.id===courseId){found=true;if(delta<0){next=previous;break;}}previous=course.id;}
        if(next||(delta<0&&found)||!page.items.length||offset+page.items.length>=page.total)break;
        offset+=page.items.length;
      }
      if(!next){notify(delta<0?"已经是第一节课程":"没有下一节课程");return;}
      await flushWorkspaceEdits();if(adjacentGate.isCurrent(ticket))setCourseId(next);
    }catch(reason){if(adjacentGate.isCurrent(ticket))setError(String(reason));}
  };
  const actionRef=useRef<(id:string)=>void>(()=>{});
  actionRef.current=id=>{
    const value=current.current;if(!value?.ready||busy.current)return;
    const seek=(offset:number)=>control(value=>({type:"seek",positionMs:Math.max(0,Math.min(value.positionMs+offset,value.durationMs??Number.MAX_SAFE_INTEGER))}));
    switch(id){
      case "player.toggle":control(value=>({type:"pause",paused:!value.paused}));break;
      case "player.seek-back":case "player.seek-back-arrow":seek(-5000);break;
      case "player.seek-forward":case "player.seek-forward-arrow":seek(5000);break;
      case "player.seek-back-large":seek(-30000);break;case "player.seek-forward-large":seek(30000);break;
      case "player.fullscreen":case "player.fullscreen-legacy":control(value=>({type:"fullscreen",enabled:!value.fullscreen}));break;
      case "player.exit-fullscreen":if(value.fullscreen)control({type:"fullscreen",enabled:false});break;
      case "player.mute":control(value=>({type:"mute",muted:!value.muted}));break;
      case "player.next":void adjacent(1);break;case "player.previous":void adjacent(-1);break;
    }
  };
  const pointer=useCallback((event:VideoPointer,native=false)=>{
    const state=interaction.current;
    const intent=classifyVideoPointer({...event,blocked:state.blocked||hasLearningOverlay(),composing:state.composing},click.current!=null);
    if(intent==="none")return;
    if(native){(document.activeElement as HTMLElement)?.blur?.();root.current?.focus();setFocus("learning");}
    if(intent==="deferClick"){
      click.current=setTimeout(()=>{const pending=click.current!=null;click.current=null;if(classifyVideoPointer({kind:"commitClick",inside:true,blocked:interaction.current.blocked||hasLearningOverlay(),composing:interaction.current.composing},pending)==="togglePause")actionRef.current("player.toggle");},Math.max(350,Math.min(5000,event.doubleClickMs||300)+50));return;
    }
    if(click.current){clearTimeout(click.current);click.current=null;}
    if(intent==="toggleFullscreen")actionRef.current("player.fullscreen");
    else if(intent==="volumeUp"||intent==="volumeDown")control(value=>({type:"volume",volume:Math.max(0,Math.min(100,value.volume+(intent==="volumeUp"?5:-5)))}));
    else if(intent==="contextMenu"){const rect=root.current?.getBoundingClientRect();setMenu({x:(rect?.left||0)+40,y:(rect?.top||0)+100});}
  },[control]);
  const pointerRef=useRef(pointer);pointerRef.current=pointer;
  useEffect(()=>{
    const ticket=gate.begin();const disposes:(()=>void)[]=[];let active=true;stopped.current=false;setError("");setSnapshot(null);current.current=null;setMenu(null);
    const scoped=(value:ScopedPlaybackEvent)=>active&&gate.isCurrent(ticket)&&value.libraryId===libraryId&&value.courseId===courseId&&value.sessionId===current.current?.sessionId;
    const listeners=Promise.all([
      listen<PlaybackSnapshot>("learning-playback-state",event=>{if(scoped(event.payload))accept(event.payload);}),
      listen<ScopedPlaybackEvent&{id:string}>("learning-playback-shortcut",event=>{if(scoped(event.payload)&&interaction.current.focus==="learning"&&!interaction.current.blocked&&!interaction.current.composing&&!hasLearningOverlay())actionRef.current(event.payload.id);}),
      listen<NativePointerEvent>("learning-playback-pointer",event=>{const value=event.payload;if(!scoped(value))return;pointerRef.current({kind:value.kind==="wheelUp"||value.kind==="wheelDown"?"wheel":value.kind,inside:true,doubleClickMs:value.doubleClickMs,deltaY:value.kind==="wheelUp"?-1:1},true);}),
    ].map(promise=>promise.then(dispose=>{if(active)disposes.push(dispose);else dispose();})));
    const key=`${libraryId}:${courseId}:${retry}`;
    if(start.current?.key!==key)start.current={key,promise:listeners.then(()=>sourceFingerprint&&courseId===initialCourseId?learningApi.startPlayback(libraryId,courseId,sourceFingerprint):learningApi.startPlayback(libraryId,courseId))};
    void start.current.promise.then(async value=>{
      if(!active||!gate.isCurrent(ticket)||value.libraryId!==libraryId||value.courseId!==courseId)return;
      accept(value);
      // Boot may emit a one-shot failure before the start reply reaches the webview.
      const confirmed=await learningApi.getPlayback(libraryId,value.sessionId);
      if(scoped(confirmed))accept(confirmed);
    }).catch(reason=>{if(active&&gate.isCurrent(ticket))setError(String(reason));});
    void learningApi.getCourse(libraryId,courseId).then(course=>{if(active&&gate.isCurrent(ticket)){setTitle(course.title);setCompleted(course.completed);}}).catch(reason=>{if(active)setError(String(reason));});
    return()=>{active=false;gate.invalidate();adjacentGate.invalidate();disposes.forEach(dispose=>dispose());if(click.current){clearTimeout(click.current);click.current=null;}};
  },[libraryId,courseId,retry,gate,adjacentGate,accept,sourceFingerprint,initialCourseId]);
  useEffect(()=>{
    const focusChanged=(event:FocusEvent)=>setFocus((event.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true]")?"editor":"learning");
    const compositionStart=()=>setComposing(true),compositionEnd=()=>setComposing(false);
    const key=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||event.isComposing||interaction.current.composing||interaction.current.blocked||hasLearningOverlay()||(event.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true]"))return;
      if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&(event.key==="m"||event.key==="M")){event.preventDefault();event.stopPropagation();bookmarkRef.current();return;}
      const binding=defaultLearningBindings.find(binding=>shortcutMatches(event,binding.shortcut));if(!binding)return;
      event.preventDefault();event.stopPropagation();if(!event.repeat||!binding.id.includes("fullscreen"))actionRef.current(binding.id);
    };
    window.addEventListener("focusin",focusChanged);window.addEventListener("compositionstart",compositionStart);window.addEventListener("compositionend",compositionEnd);window.addEventListener("keydown",key,true);
    return()=>{window.removeEventListener("focusin",focusChanged);window.removeEventListener("compositionstart",compositionStart);window.removeEventListener("compositionend",compositionEnd);window.removeEventListener("keydown",key,true);};
  },[]);
  useEffect(()=>{if(snapshot?.ready)control({type:"shortcuts",bindings:nativeBindings(defaultLearningBindings,blocked||composing?"dialog":focus)});},[snapshot?.sessionId,snapshot?.ready,focus,blocked,composing,control]);
  useEffect(()=>{
    if(!help)return;
    const close=()=>{setHelp(false);helpButton.current?.focus();};
    const key=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close();}else if(event.key==="Tab"){event.preventDefault();helpDialog.current?.querySelector<HTMLButtonElement>("button")?.focus();}};
    const outside=(event:PointerEvent)=>{if(!helpDialog.current?.contains(event.target as Node)&&!helpButton.current?.contains(event.target as Node))close();};
    window.addEventListener("keydown",key,true);window.addEventListener("pointerdown",outside,true);
    return()=>{window.removeEventListener("keydown",key,true);window.removeEventListener("pointerdown",outside,true);};
  },[help]);
  useEffect(()=>{if(snapshot?.ready&&!hasLearningOverlay()&&document.activeElement===document.body)root.current?.focus();},[snapshot?.ready]);
  // Auto-load the latest course subtitle into the native player on startup
  useEffect(()=>{
    if(!snapshot?.ready||snapshot.subtitleId!=null||typeof learningApi.listSubtitles!=="function"||typeof learningApi.loadSubtitle!=="function")return;
    const key=`${libraryId}:${courseId}:${snapshot.sessionId}`;
    if(autoLoadedSubRef.current===key)return;
    autoLoadedSubRef.current=key;
    let active=true;
    void learningApi.listSubtitles(libraryId,courseId).then(rows=>{
      if(!active||current.current?.sessionId!==snapshot.sessionId)return;
      const latest=[...rows].reverse().find(r=>r.cueCount>0);
      if(latest)void learningApi.loadSubtitle(libraryId,snapshot.sessionId,latest.id).catch(()=>{});
    }).catch(()=>{});
    return()=>{active=false;};
  },[snapshot?.ready,snapshot?.sessionId,snapshot?.subtitleId,libraryId,courseId]);
  // Auto-mark course completed at >= 95% playback progress
  useEffect(()=>{
    if(!snapshot?.ready||completed||!snapshot.durationMs||snapshot.durationMs<10000)return;
    const key=`${libraryId}:${courseId}`;
    if(autoCompletedRef.current===key)return;
    if(snapshot.positionMs/snapshot.durationMs>=0.95){
      autoCompletedRef.current=key;
      control({type:"completed",completed:true});
      notify("播放进度已达 95%，自动标记为已完成");
    }
  },[snapshot?.ready,snapshot?.positionMs,snapshot?.durationMs,completed,libraryId,courseId,control,notify]);
  // Auto-play next course countdown when playback ends
  useEffect(()=>{
    if(!snapshot?.ended||!autoPlayNext){setAutoNextCountdown(null);return;}
    setAutoNextCountdown(3);
  },[snapshot?.ended,autoPlayNext]);
  useEffect(()=>{
    if(autoNextCountdown===null)return;
    if(autoNextCountdown<=0){setAutoNextCountdown(null);void adjacent(1);return;}
    const timer=window.setTimeout(()=>setAutoNextCountdown(v=>v!==null?v-1:null),1000);
    return()=>window.clearTimeout(timer);
  },[autoNextCountdown]);
  const failure=error||snapshot?.error||snapshot?.saveError;
  return <section ref={root} tabIndex={-1} className="learning-workspace" role="region" aria-label="学习播放器">
    <header className="learning-header"><button className="secondary-button" disabled={leaving} onClick={()=>void back()}><ArrowLeft size={16}/>{backLabel||(projectId?"返回项目":"返回视频详情")}</button><div><span className="eyebrow">LEARNING WORKSPACE</span><h1>{title}</h1></div><div style={{display:"inline-flex",gap:6}}><button type="button" className={`secondary-button ${alwaysOnTop?"active":""}`} aria-pressed={alwaysOnTop} title="窗口置顶，方便悬浮在 UE / Blender 旁对照学习" onClick={()=>void toggleAlwaysOnTop()}><Pin size={15}/>{alwaysOnTop?"已置顶":"置顶对照"}</button><button ref={helpButton} className="secondary-button" onClick={()=>setHelp(value=>!value)} aria-expanded={help}><Keyboard size={16}/>快捷键</button></div></header>
    {failure&&<div className="learning-error" role="alert"><span>{failure}</span><button className="secondary-button" disabled={leaving} onClick={()=>{setError("");setRetry(value=>value+1);}}>重试播放</button></div>}
    {autoNextCountdown!==null&&<div className="learning-autonext-banner" role="status"><span>本课已播完，{autoNextCountdown} 秒后自动连播下一课…</span><div style={{display:"inline-flex",gap:6}}><button type="button" className="primary-button" style={{height:26,fontSize:12}} onClick={()=>{setAutoNextCountdown(null);void adjacent(1);}}>立即下一课</button><button type="button" className="secondary-button" style={{height:26,fontSize:12}} onClick={()=>setAutoNextCountdown(null)}>取消</button></div></div>}
    {!snapshot&&!failure&&<LoadFeedback label="正在启动原生播放器…" skeleton/>}
    {panelError&&<div className="learning-error" role="alert"><span>{panelError}</span><button className="secondary-button" onClick={()=>setPanelRead(value=>value+1)}>重新读取布局</button></div>}
    <div className="learning-workspace-actions"><button className="secondary-button" aria-pressed={!!panels.focusSnapshot} onClick={()=>changePanels(togglePanelFocus)}>{panels.focusSnapshot?"恢复面板布局":"专注学习"}</button>
    <button className="secondary-button" disabled={!snapshot?.ready||leaving} aria-pressed={completed} onClick={()=>control({type:"completed",completed:!completed})}>{completed?"已完成 · 恢复学习":"标记课程完成"}</button><button className={`secondary-button ${autoPlayNext?"active":""}`} aria-pressed={autoPlayNext} onClick={()=>setAutoPlayNext(v=>!v)}><SkipForward size={14}/>{autoPlayNext?"自动连播：开":"自动连播：关"}</button><button className="secondary-button" disabled={leaving} onClick={createExcerpt}>创建学习摘录</button></div>
    <div className="learning-stage-row">
      <WorkspacePanel label="课程导航" side="left" state={panels.left} limits={seriesLimits} onChange={next=>changePanels(value=>setLayoutPanel(value,"left",next))} tabs={[{id:"series",label:"课程系列",icon:<ListVideo size={18}/>,content:<LearningSeries libraryId={libraryId} courseId={courseId} onOrderChange={ids=>{seriesOrder.current=ids;}} onOpen={async id=>{if(busy.current)return;const ticket=adjacentGate.begin();await flushWorkspaceEdits();if(adjacentGate.isCurrent(ticket))setCourseId(id);}}/>}]}/>
      <div className="learning-video-stage">{snapshot&&<NativeLearningSurface snapshot={snapshot} hidden={!!menu||help} onBlockedChange={setBlocked} onPointer={pointer} onError={setError}/>} {snapshot&&!snapshot.ready&&!failure&&<LoadFeedback label="正在校验视频并等待首帧…"/>}</div>
      <WorkspacePanel label="学习资料" side="right" state={panels.right} limits={detailLimits} onChange={next=>changePanels(value=>setLayoutPanel(value,"right",next))} tabs={[
        {id:"transcript",label:"课程字幕",icon:<Captions size={18}/>,content:<TranscriptPanel libraryId={libraryId} courseId={courseId} sessionId={snapshot?.ready?snapshot.sessionId:undefined} currentPositionMs={snapshot?.positionMs} onSeek={positionMs=>control({type:"seek",positionMs})} onSelection={items=>setSelectedCues({courseId,items})} onCuesLoaded={setLoadedCues} onQuoteToNote={cue=>{addStudyNote(cue.text.replace(/\r?\n/g," "),"note",cue.startMs,{tag:"point"});notify(`已将 ${learningTime(cue.startMs)} 字幕记入随堂笔记`);}} notify={notify}/>},
        {id:"analysis",label:"课程分析",icon:<Sparkles size={18}/>,content:<QuickCourseAnalysis key={`${libraryId}:${courseId}`} libraryId={libraryId} courseId={courseId} courseTitle={title} durationMs={snapshot?.durationMs} currentPositionMs={snapshot?.positionMs} canSeek={!!snapshot?.ready&&!snapshot.error&&!leaving} onSeek={positionMs=>control({type:"seek",positionMs})} onChaptersReady={setChapters} notify={notify}/>},
        {id:"notes",label:"随堂笔记",icon:<NotebookPen size={18}/>,content:<StudyNotesPanel libraryId={libraryId} courseId={courseId} courseTitle={title} currentPositionMs={snapshot?.positionMs??0} items={studyNotes} onAdd={addStudyNote} onUpdate={updateStudyNote} onDelete={deleteStudyNote} onSeek={positionMs=>control({type:"seek",positionMs})} onAutoPause={()=>{if(current.current?.ready&&!current.current.paused)control({type:"pause",paused:true});}} onAutoResume={()=>{if(current.current?.ready&&current.current.paused)control({type:"pause",paused:false});}} notify={notify}/>},
        {id:"tutor",label:"AI 助教",icon:<Bot size={18}/>,content:<CourseAiTutorPanel libraryId={libraryId} courseId={courseId} courseTitle={title} currentPositionMs={snapshot?.positionMs??0} cues={loadedCues} aiChapters={chapters} customChapters={customChapters} onAddChapter={addCustomChapter} onDeleteChapter={deleteCustomChapter} onSeek={positionMs=>control({type:"seek",positionMs})} onSaveToNotes={(text,timeMs)=>addStudyNote(text,"note",timeMs,{tag:"point"})} notify={notify}/>},
      ]}/>
    </div>
    {snapshot&&<LearningControls key={snapshot.sessionId} snapshot={snapshot} disabled={!snapshot.ready||!!snapshot.error||leaving} onAction={control} chapters={mergedChapters} bookmarks={studyNotes.map(n=>({id:n.id,timeMs:n.timeMs,label:n.text}))} onAddBookmark={dropQuickBookmark}/>}
    {excerpt&&<ExcerptComposer libraryId={libraryId} courseId={courseId} selection={excerpt} durationMs={snapshot?.durationMs} projectId={projectId} onClose={()=>setExcerpt(null)} onOpen={openExcerptReceipt}/>}
    {help&&<div ref={helpDialog} className="learning-shortcut-help" data-native-overlay role="dialog" aria-modal="true" aria-label="播放器快捷键"><header><h2>播放器快捷键</h2><button className="secondary-button" autoFocus onClick={()=>{setHelp(false);helpButton.current?.focus();}}>关闭</button></header><p>编辑输入、中文输入法和弹窗优先。单击播放/暂停，双击全屏，视频区域滚轮调整音量。</p><dl>{defaultLearningBindings.map(binding=><div key={binding.id}><dt>{learningBindingLabels[binding.id]}</dt><dd><kbd>{binding.shortcut}</kbd></dd></div>)}</dl></div>}
    {menu&&<ContextMenu {...menu} title="播放控制" onClose={()=>setMenu(null)} items={[{label:snapshot?.paused?"播放":"暂停",run:()=>actionRef.current("player.toggle")},{label:"后退 5 秒",run:()=>actionRef.current("player.seek-back")},{label:"前进 5 秒",run:()=>actionRef.current("player.seek-forward")},{label:"切换全屏",run:()=>actionRef.current("player.fullscreen")},{label:"快捷键说明",run:()=>setHelp(true)}]}/>}
  </section>;
}
