import React from 'react'
import LinkedFrameTile, { type FrameLink } from './LinkedFrameTile'

/** 参考行的单帧格：按槽 key 给出「接着线」的那几格。断开就是断那条线，格子回到空的「+」。 */
export function linkedFrameCells(links: Readonly<Record<string, FrameLink>>, disconnect: ((edgeId: string) => void) | undefined, dimmed: boolean): Record<string, React.ReactNode> {
  return Object.fromEntries(Object.entries(links).map(([key, link]) => [key,
    <LinkedFrameTile key={link.edgeId} link={link} dimmed={dimmed} {...(disconnect ? { onUnlink: () => disconnect(link.edgeId) } : {})} />]))
}
