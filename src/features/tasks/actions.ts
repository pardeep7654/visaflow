"use server";

import { z } from "zod";
import { taskSchema, taskStatusSchema, type TaskInput, type TaskStatusInput } from "@/lib/validations/tasks";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import { changeTaskStatus, createTask, updateTask } from "@/server/services/task.service";

export async function saveTaskAction(agencySlug: string, input: TaskInput) {
  return runTenantAction(agencySlug, "task.save_failed", async (ctx) => {
    const v = parseInput(taskSchema, input);
    if (v.taskId) {
      await updateTask(ctx, parseInput(z.uuid(), v.taskId), v);
      return { taskId: v.taskId };
    }
    const { id } = await createTask(ctx, v);
    return { taskId: id };
  });
}

export async function changeTaskStatusAction(agencySlug: string, input: TaskStatusInput) {
  return runTenantAction(agencySlug, "task.status_failed", (ctx) => changeTaskStatus(ctx, parseInput(taskStatusSchema, input)));
}
