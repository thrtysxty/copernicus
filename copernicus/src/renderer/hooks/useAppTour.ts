import { useEffect, useRef } from 'react'

export function useAppTour({
  hasCompletedTour,
  showSplash,
  isWizard,
  triggerTour,
}: {
  hasCompletedTour: boolean
  showSplash: boolean
  isWizard: boolean
  triggerTour: () => void
}) {
  // Fire at most once per app session. Without this guard the effect can
  // re-run (e.g. when isWizard flips) and force activeView back to 'planner',
  // which silently swallows every navigation click.
  const triggeredRef = useRef(false)

  useEffect(() => {
    if (triggeredRef.current) return
    if (!hasCompletedTour && !showSplash && !isWizard) {
      triggeredRef.current = true
      triggerTour()
    }
  }, [hasCompletedTour, showSplash, isWizard, triggerTour])
}
