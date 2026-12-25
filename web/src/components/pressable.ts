// Click targets that can't be a <button> (map marks in an <svg>, list rows that hold their own button): Tab reaches
// them, Enter / Space press them, and keyboard focus shows a ring (keyboard.css).

import type { KeyboardEvent } from 'react'
import './keyboard.css'

export function pressable(onPress: () => void) {
  return {
    role: 'button',
    tabIndex: 0,
    'data-press': '',
    onClick: onPress,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return // a button inside handles its own keys
      e.preventDefault()
      onPress()
    },
  } as const
}
