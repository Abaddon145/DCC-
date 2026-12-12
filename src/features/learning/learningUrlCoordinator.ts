import { api } from "../../lib/api";
import type { LibraryTask } from "../../types";
import { learningApi } from "./api";
import { computeUniformFrameTimes } from "./learningStudioUtils";
import type { Course } from "./types";

export interface TrackedUrlJob {
  taskId: string;
  libraryId: string;
  url: string;
  title: string;
  seriesId: string | null;
  autoAnalyze: boolean;
  status: "downloading" | "creating_course" | "done" | "failed";
  message?: string;
  course?: Course;
}

const STORAGE_KEY = "dcc-learning-url-jobs:v1";

type Listener = () => void;

const listeners = new Set<Listener>();
const processingTaskIds = new Set<string>();
let seriesWriteChain: Promise<void> = Promise.resolve();
let pollTimer: number | null = null;
let jobsCache: TrackedUrlJob[] | null = null;

function readJobs(): TrackedUrlJob[] {
  if (jobsCache) return jobsCache;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      jobsCache = [];
      return jobsCache;
    }
    const parsed = JSON.parse(raw);
    jobsCache = Array.isArray(parsed) ? (parsed as TrackedUrlJob[]).slice(0, 150) : [];
    return jobsCache;
  } catch {
    jobsCache = [];
    return jobsCache;
  }
}

function writeJobs(next: TrackedUrlJob[]) {
  jobsCache = next.slice(0, 150);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(jobsCache));
  } catch {
    // ignore quota errors
  }
  listeners.forEach((fn) => fn());
}

export function extractDownloadedEntries(result: unknown): Array<{ entryId: string; name?: string }> {
  if (!result || typeof result !== "object") return [];
  const obj = result as Record<string, unknown>;
  const out: Array<{ entryId: string; name?: string }> = [];
  if (Array.isArray(obj.rows)) {
    for (const row of obj.rows) {
      if (row && typeof row === "object") {
        const rec = row as Record<string, unknown>;
        const id =
          typeof rec.entryId === "string"
            ? rec.entryId
            : typeof rec.mediaId === "string"
              ? rec.mediaId
              : null;
        if (id) {
          out.push({ entryId: id, name: typeof rec.name === "string" ? rec.name : undefined });
        }
      }
    }
  }
  if (!out.length) {
    const id =
      typeof obj.entryId === "string"
        ? obj.entryId
        : typeof obj.mediaId === "string"
          ? obj.mediaId
          : null;
    if (id) {
      out.push({ entryId: id, name: typeof obj.name === "string" ? obj.name : undefined });
    }
  }
  return out;
}

function patchJob(taskId: string, patch: Partial<TrackedUrlJob>) {
  const current = readJobs();
  writeJobs(current.map((job) => (job.taskId === taskId ? { ...job, ...patch } : job)));
}

async function finalizeJob(job: TrackedUrlJob, task: LibraryTask) {
  const entries = extractDownloadedEntries(task.result);
  if (!entries.length) {
    patchJob(job.taskId, { status: "failed", message: "下载完成但未返回媒体条目 ID" });
    return;
  }
  patchJob(job.taskId, { status: "creating_course", title: entries[0].name || job.title });
  let primaryCourse: Course | undefined;
  try {
    for (const downloaded of entries) {
      const course = await learningApi.ensureCourse(job.libraryId, downloaded.entryId);
      if (!primaryCourse) primaryCourse = course;
      if (job.seriesId) {
        const targetSeriesId = job.seriesId;
        seriesWriteChain = seriesWriteChain
          .catch(() => undefined)
          .then(async () => {
            const latestSeriesList = await learningApi.listSeries(job.libraryId);
            const latest = latestSeriesList.find((s) => s.id === targetSeriesId);
            if (latest && !latest.orderedCourseIds.includes(course.id)) {
              await learningApi.setSeriesMembers(job.libraryId, latest.id, latest.revision, [
                ...latest.orderedCourseIds,
                course.id,
              ]);
            }
          });
        await seriesWriteChain;
      }
      if (job.autoAnalyze) {
        try {
          const subs = await learningApi.listSubtitles(job.libraryId, course.id);
          const sub = [...subs].reverse().find((row) => row.cueCount > 0);
          const frames = computeUniformFrameTimes(course.durationMs, 3);
          if (sub || frames.length) {
            const preview = await learningApi.prepareCourseAnalysis(job.libraryId, course.id, {
              subtitleId: sub?.id || null,
              frameTimesMs: frames,
            });
            await api.startLibraryTask(
              {
                kind: "courseAnalysis",
                request: { courseId: course.id, previewId: preview.previewId, stage: "segments", autoSummary: true },
              },
              job.libraryId
            );
          }
        } catch {
          // non-fatal
        }
      }
    }
    window.dispatchEvent(new CustomEvent("learning-memberships-changed", { detail: { libraryId: job.libraryId } }));
    patchJob(job.taskId, {
      status: "done",
      course: primaryCourse,
      title: primaryCourse?.title || job.title,
      message: "已下载并自动建课",
    });
  } catch (reason) {
    patchJob(job.taskId, { status: "failed", message: `自动建课失败：${String(reason)}` });
  }
}

async function pollPendingJobs() {
  const pending = readJobs().filter((j) => j.status === "downloading");
  if (!pending.length) {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    return;
  }
  if (typeof api.getLibraryTask !== "function") return;
  for (const job of pending) {
    if (processingTaskIds.has(job.taskId)) continue;
    try {
      const task = await api.getLibraryTask(job.taskId);
      if (!task) continue;
      if (task.status === "completed") {
        processingTaskIds.add(job.taskId);
        void finalizeJob(job, task).finally(() => processingTaskIds.delete(job.taskId));
      } else if (["failed", "cancelled", "interrupted", "stopped"].includes(task.status)) {
        patchJob(job.taskId, { status: "failed", message: task.message || `任务状态：${task.status}` });
      }
    } catch {
      // ignore transient errors
    }
  }
}

export function ensureLearningUrlCoordinatorStarted() {
  const hasPending = readJobs().some((j) => j.status === "downloading");
  if (!hasPending) return;
  if (pollTimer === null) {
    pollTimer = window.setInterval(() => {
      void pollPendingJobs();
    }, 2000);
  }
}

export function registerLearningUrlJobs(newJobs: TrackedUrlJob[]) {
  const existing = readJobs();
  const seen = new Set(newJobs.map((j) => j.taskId));
  writeJobs([...newJobs, ...existing.filter((j) => !seen.has(j.taskId))]);
  ensureLearningUrlCoordinatorStarted();
}

export function getLearningUrlJobs(libraryId: string): TrackedUrlJob[] {
  return readJobs().filter((j) => j.libraryId === libraryId);
}

export function clearFinishedLearningUrlJobs(libraryId: string) {
  writeJobs(readJobs().filter((j) => j.libraryId !== libraryId || j.status === "downloading" || j.status === "creating_course"));
}

export function subscribeLearningUrlJobs(listener: Listener): () => void {
  listeners.add(listener);
  ensureLearningUrlCoordinatorStarted();
  return () => {
    listeners.delete(listener);
  };
}
