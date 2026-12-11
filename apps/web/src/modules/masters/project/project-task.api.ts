/**
 * Tasks of one project (contract `masters/projects.ts`):
 *
 *   GET    /projects/:id/tasks                 every task      → useProjectTasks
 *   POST   /projects/:id/tasks                 add             → useAddProjectTask
 *   PATCH  /projects/:id/tasks/:taskId         edit / toggle   → useUpdateProjectTask
 *   DELETE /projects/:id/tasks/:taskId         delete          → useDeleteProjectTask
 *
 * Any task change refreshes the project's task list, the project record (its task counts and %
 * complete) and the project lists (they show % complete too).
 */
import {
  projectTaskListResponseSchema,
  projectTaskSchema,
  type ProjectTaskInput,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/core/api/client';
import { projectApi, projectPaths } from './project.api';

/** The delete answer (204) is not read. */
const noContent = z.unknown();

const tasksPath = (projectId: string) => `${projectPaths.view(projectId)}/tasks`;
const taskPath = (projectId: string, taskId: string) => `${tasksPath(projectId)}/${taskId}`;

export const projectTaskKeys = {
  list: (projectId: string) => [...projectApi.keys.all, 'tasks', projectId] as const,
};

export function useProjectTasks(projectId: string) {
  return useQuery({
    queryKey: projectTaskKeys.list(projectId),
    queryFn: ({ signal }) =>
      api.get(tasksPath(projectId), projectTaskListResponseSchema, { signal }),
  });
}

function useAfterTaskChange(projectId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: projectTaskKeys.list(projectId) });
    void queryClient.invalidateQueries({ queryKey: projectApi.keys.detail(projectId) });
    void queryClient.invalidateQueries({ queryKey: projectApi.keys.lists });
  };
}

export function useAddProjectTask(projectId: string) {
  const afterChange = useAfterTaskChange(projectId);
  return useMutation({
    mutationFn: (input: ProjectTaskInput) =>
      api.post(tasksPath(projectId), projectTaskSchema, input),
    onSuccess: afterChange,
  });
}

export function useUpdateProjectTask(projectId: string) {
  const afterChange = useAfterTaskChange(projectId);
  return useMutation({
    mutationFn: ({ taskId, input }: { taskId: string; input: ProjectTaskInput }) =>
      api.patch(taskPath(projectId, taskId), projectTaskSchema, input),
    onSuccess: afterChange,
  });
}

export function useDeleteProjectTask(projectId: string) {
  const afterChange = useAfterTaskChange(projectId);
  return useMutation({
    mutationFn: (taskId: string) => api.delete(taskPath(projectId, taskId), noContent),
    onSuccess: afterChange,
  });
}
