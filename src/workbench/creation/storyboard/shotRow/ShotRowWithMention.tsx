import React, { type JSX } from 'react'
import { CharacterReferenceNamesContext } from '../../../assets/referenceNames'
import type { AnchorCardRuntime } from '../exec/storyboardRowStatus'
import StoryboardShotRow from './StoryboardShotRow'
import { useShotRowMentions, type ShotMentionPool } from './useShotMentionSource'

/**
 * 行级 @ mention 适配层（C1）：`useShotMentionSource` 需要 shot 作为参数，所以必须在行级调用。
 * 这一层**只**负责把 hook 的产出补进行 props——其余 props 原样透传（以前逐字段重列一遍，
 * 每加一个行属性就要在三处同步，是典型的"同一份契约抄了两遍"）。
 */
type ShotRowProps = React.ComponentProps<typeof StoryboardShotRow>

export function ShotRowWithMention({
  rowProps,
  anchorCards,
  pool,
}: {
  rowProps: ShotRowProps
  anchorCards: AnchorCardRuntime[]
  pool: ShotMentionPool
}): JSX.Element {
  const { mentionSearch, onMentionSelect, referenceByUrl, characterNameByUrl, thumbnailByUrl, currentReferenceUrls, mentionUpload, frameMentionInput } =
    useShotRowMentions(rowProps.shot, anchorCards, pool)
  return (
    <CharacterReferenceNamesContext.Provider value={characterNameByUrl}>
      <StoryboardShotRow
        {...rowProps}
        mentionSearch={mentionSearch}
        onMentionSelect={onMentionSelect}
        referenceByUrl={referenceByUrl}
        thumbnailByUrl={thumbnailByUrl}
        currentRefUrls={currentReferenceUrls}
        mentionUpload={mentionUpload}
        frameMentionInput={frameMentionInput}
      />
    </CharacterReferenceNamesContext.Provider>
  )
}
