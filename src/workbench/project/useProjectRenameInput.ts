import React from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectRenameCommand, ProjectRenameReceipt } from '../../../electron/shared/contracts/projectSave'
import { ProjectNameConflictError } from '../../../electron/shared/contracts/projectSaveFailure'
import { toast, useToastStore } from '../../ui/toast'
import { showUndoToast } from '../../utils/showUndoToast'
import type { LocalProjectSummary } from '../library/localProjectStore'
import { projectOperationFailureText } from './projectOperationFailureText'
import { applyRenameReceipt, sameProjectInstance } from './projectRename'
import { isImeComposing } from '../../design/textEntry'

export type RenameProject = (
  target: LocalProjectSummary,
  name: string,
  undoOf?: ProjectRenameCommand['undoOf'],
) => Promise<ProjectRenameReceipt | null>

// 顶栏拿到的可能是打开时的整记录。编辑依据只保留当时可证明的目标和所见名称。
function capture(project: LocalProjectSummary): LocalProjectSummary {
  const { id, name, createdAt, updatedAt, revision, rootPath, nativeDirectoryInstance, immutableProjectUuid, projectGeneration } = project
  return { id, name, createdAt, updatedAt, revision, rootPath, nativeDirectoryInstance, immutableProjectUuid, projectGeneration }
}

type Edit = { target: LocalProjectSummary; value: string; pending?: boolean; problem?: string }

export function useProjectRenameInput(
  project: LocalProjectSummary | null | undefined,
  rename: RenameProject | undefined,
  trigger: React.RefObject<HTMLButtonElement | null>,
) {
  const { t } = useTranslation()
  const [edit, renderEdit] = React.useState<Edit | null>(null)
  const editRef = React.useRef<Edit | null>(null)
  // Enter / Esc 后的失焦可能早于下一次渲染。事件和渲染共用同一份编辑快照。
  const setEdit = React.useCallback((next: Edit | null) => {
    editRef.current = next
    renderEdit(next)
  }, [])
  // 只在本处还要用户确认时显示错误。另一张卡可能报同样的错，不能按文案撤回。
  const noticeId = React.useId()
  const problem = edit?.pending ? undefined : edit?.problem
  React.useLayoutEffect(() => {
    if (!problem) return
    const notices = useToastStore.getState()
    const id = notices.push({ id: `project-rename:${noticeId}`, message: problem, type: 'error' })
    return () => notices.remove(id)
  }, [noticeId, problem])
  const inputRef = React.useRef<HTMLInputElement>(null)
  const live = React.useRef(project)
  const operation = React.useRef<AbortController | null>(null)
  const [completed, setCompleted] = React.useState<{
    receipt: ProjectRenameReceipt
    target: LocalProjectSummary
    write: RenameProject
    controller: AbortController
    translate: typeof t
  } | null>(null)

  React.useLayoutEffect(() => {
    const previous = live.current
    live.current = project
    if (previous && previous !== project && (!project || !sameProjectInstance(previous, project))) {
      operation.current?.abort()
      operation.current = null
      setEdit(null)
    }
  }, [project, setEdit])
  React.useLayoutEffect(() => () => {
    operation.current?.abort()
    operation.current = null
  }, [])

  // 只有本次回执和可见摘要对上，才向发起窗口提供撤销。后续投图、同名绕回也会使它失效。
  const matched = Boolean(completed && project && project.revision === completed.receipt.revision
    && project.name === completed.receipt.name && sameProjectInstance(project, completed.target))
  React.useLayoutEffect(() => {
    if (!completed) return
    const { receipt, controller, target, write, translate } = completed
    if (!matched) {
      const visible = live.current
      if (!visible || visible.revision === undefined || visible.revision >= receipt.revision) controller.abort()
      return
    }
    const { signal } = controller
    if (signal.aborted) return
    showUndoToast({
      message: translate('studio.renameSaved', { name: receipt.name }),
      isUndoable: () => !signal.aborted,
      watchUndoable: (check) => {
        signal.addEventListener('abort', check)
        return () => signal.removeEventListener('abort', check)
      },
      onUndo: () => {
        controller.abort()
        const { operationId, revision, fingerprint } = receipt
        void write(target, receipt.previousName, { operationId, revision, fingerprint }).then((result) => {
          if (operation.current !== controller || !live.current || !result) return
          if (result.registrationPending && applyRenameReceipt(live.current, result)) {
            toast(translate('studio.renamePending'), 'warning')
          }
        }, (error: unknown) => {
          if (operation.current === controller && live.current?.revision === revision && sameProjectInstance(live.current, target)) {
            const failure = error instanceof ProjectNameConflictError
              ? translate('studio.renameChanged') : projectOperationFailureText('rename', error, translate)
            toast(failure, 'error')
          }
        })
      },
    })
    return () => controller.abort()
  }, [completed, matched, project?.revision])

  const start = () => {
    if (!project || !rename) return
    if (editRef.current) {
      inputRef.current?.focus()
      return
    }
    const target = capture(project)
    if (!sameProjectInstance(project, target)) {
      toast(t('studio.renameChanged'), 'warning')
      return
    }
    operation.current?.abort()
    operation.current = new AbortController()
    setCompleted(null)
    setEdit({ target, value: project.name })
  }

  // 等 React 卸下输入框、挂回顶栏按钮再归还焦点。保存期间已转去别处时不抢回来。
  const returnFocus = React.useRef(false)
  React.useLayoutEffect(() => {
    if (edit || !returnFocus.current) return
    returnFocus.current = false
    if (document.activeElement === document.body) trigger.current?.focus()
  }, [edit, trigger])

  const close = (keyboard: boolean) => {
    returnFocus.current = keyboard && document.activeElement === inputRef.current
    setEdit(null)
  }

  const editable = () => {
    const current = editRef.current
    return current?.pending ? null : current
  }

  const commit = async (keyboard: boolean) => {
    const draft = editable()
    const controller = operation.current
    if (!draft || !rename || !controller || controller.signal.aborted || (!keyboard && draft.problem)) return
    const name = draft.value.trim()
    if (!name || name === draft.target.name.trim()) return close(keyboard)
    setEdit({ ...draft, pending: true })
    try {
      const receipt = await rename(draft.target, name)
      if (controller.signal.aborted) return
      close(keyboard)
      const current = live.current
      if (!current || !receipt) return
      const next = applyRenameReceipt(current, receipt)
      if (!next) return
      if (receipt.registrationPending) {
        toast(t('studio.renamePending'), 'warning')
        return
      }
      setCompleted({ receipt, target: capture(next), write: rename, controller, translate: t })
    } catch (error: unknown) {
      if (controller.signal.aborted || !live.current) return
      const { target } = draft
      const conflict = error instanceof ProjectNameConflictError
      const newer = (live.current.revision ?? 0) > (target.revision ?? 0)
      if (newer && (!conflict || live.current.name !== error.currentName)) {
        setEdit({ ...draft, pending: false, problem: t('studio.renameChanged') })
        return
      }
      setEdit({
        ...draft, target: conflict ? { ...target, name: error.currentName } : target, pending: false,
        problem: projectOperationFailureText('rename', error, t),
      })
    }
  }

  const input: React.ComponentPropsWithRef<'input'> | null =
    !edit || !project || !sameProjectInstance(edit.target, project) ? null : {
      ref: inputRef,
      value: edit.value,
      readOnly: edit.pending,
      'aria-busy': edit.pending,
      'aria-invalid': edit.problem ? true : undefined,
      title: edit.problem,
      'aria-description': edit.problem,
      onChange: (event) => {
        const draft = editable()
        if (draft) setEdit({ ...draft, value: event.currentTarget.value })
      },
      onBlur: () => void commit(false),
      onKeyDown: (event) => {
        event.stopPropagation()
        if (isImeComposing(event) || (event.key !== 'Enter' && event.key !== 'Escape')) return
        event.preventDefault()
        if (event.key === 'Escape') {
          if (editable()) close(true)
        } else void commit(true)
      },
    }
  return { start, input }
}
