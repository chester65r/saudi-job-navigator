import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "./auth/middleware.ts";
import {
  analyzeJob,
  analyzePipeline,
  type JobAnalysisInput,
  type PipelineAnalysisInput,
} from "@/lib/ai-analyzer";

export const analyzeJobServerFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: JobAnalysisInput) => ({
    role: String(input?.role ?? "").trim().slice(0, 120),
    company: String(input?.company ?? "").trim().slice(0, 80),
    city: String(input?.city ?? "").trim().slice(0, 80),
    jobDescription: String(input?.jobDescription ?? "").trim().slice(0, 2000),
    cvSummary: String(input?.cvSummary ?? "").trim().slice(0, 800),
    knownAnswers: Array.isArray(input?.knownAnswers) ? input.knownAnswers.slice(0, 12) : [],
  }))
  .handler(async ({ context, data }) => {
    const { allowServiceRequest } = await import("./service-rate-limit");
    if (!(await allowServiceRequest(context.userId, "analysis", 60))) {
      const { analyzeJobLocally } = await import("./ai-analyzer");
      return analyzeJobLocally(data);
    }
    return analyzeJob(data, fetch, process.env);
  });

export const analyzePipelineServerFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: PipelineAnalysisInput) => ({
    city: String(input?.city ?? "").trim().slice(0, 80),
    cvSummary: String(input?.cvSummary ?? "").trim().slice(0, 600),
    dailyGoalTarget: Number(input?.dailyGoalTarget ?? 3),
    applications: Array.isArray(input?.applications) ? input.applications.slice(0, 25) : [],
  }))
  .handler(async ({ context, data }) => {
    const { allowServiceRequest } = await import("./service-rate-limit");
    if (!(await allowServiceRequest(context.userId, "analysis", 60))) {
      const { analyzePipelineLocally } = await import("./ai-analyzer");
      return analyzePipelineLocally(data);
    }
    return analyzePipeline(data, fetch, process.env);
  });
