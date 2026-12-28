import React from 'react'

/** 素材库与助手只接外部文件。带文字的拖放要在编辑器写入前认领，其他交给原来的目标。 */
export function useAssetFileDrop(receive: (files: FileList) => void) {
  const [isDragOver, setIsDragOver] = React.useState(false)
  const onDragOver = React.useCallback<React.DragEventHandler<HTMLElement>>((event) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setIsDragOver(true)
  }, [])

  const onDragLeave = React.useCallback<React.DragEventHandler<HTMLElement>>((event) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setIsDragOver(false)
  }, [])

  const onDrop = React.useCallback<React.DragEventHandler<HTMLElement>>((event) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setIsDragOver(false)
    receive(event.dataTransfer.files)
  }, [receive])

  return { isDragOver, onDragOver, onDragLeave, onDrop }
}
