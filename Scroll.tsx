import { gsap, ScrollTrigger } from "gsap/all"
import type Lenis from "lenis"
import type { LenisOptions } from "lenis"
import "lenis/dist/lenis.css"
import { type LenisRef, ReactLenis, useLenis } from "lenis/react"
import { useEffect, useState } from "react"
import { isBrowser } from "./deviceDetection"
import TypedEventEmitter from "./TypedEventEmitter"

const locks: symbol[] = []
const locksChange = new TypedEventEmitter<{ change: [] }>()

export const refreshScrollLocks = () => {
	locksChange.dispatchEvent("change")
}

export { useLenis }

/**
 * lock and unlock the scroller, without interfering with other tools that also lock the scroller
 *
 * you can can either lock the scrolling
 * or force to unlock scrolling (even if locks exist)
 */
export const createScrollLock = (type: "lock" | "unlock" = "lock") => {
	const lockId = Symbol(`scroll-${type}`)

	locks.push(lockId)
	locksChange.dispatchEvent("change")

	return {
		/**
		 * you can call this multiple times without issue if it's more convenient
		 */
		release: () => {
			const index = locks.indexOf(lockId)

			if (index >= 0) {
				locks.splice(index, 1)
				locksChange.dispatchEvent("change")
			}
		},
	}
}

/**
 * lock and unlock the scroller, without interfering with other tools that also lock the scroller
 * plus some react state sugar for scroll locking to make it easier to use
 * locks are also automatically released on unmount
 *
 * you can can either lock the scrolling
 * or force to unlock scrolling (even if locks exist)
 *
 * you can also set the value via the second argument if you have external state
 */
export const useScrollLock = (
	type: "lock" | "unlock" = "lock",
	value?: boolean,
) => {
	const [locked, setLocked] = useState(false)
	const shouldLock = value ?? locked

	useEffect(() => {
		if (shouldLock) {
			const lock = createScrollLock(type)

			return () => lock.release()
		}
	}, [type, shouldLock])

	return [locked, setLocked] as const
}

/**
 * shorthand for pins, which selects "fixed" if scroller is off and "transform"
 * if scroller is on
 */
export const usePinType = () => {
	const isSmooth = useIsSmooth()
	return isSmooth ? "transform" : "fixed"
}

/**
 * returns true if scroll smoothing is enabled
 */
export const useIsSmooth = () => {
	const [smooth, setSmooth] = useState(
		typeof window !== "undefined" &&
			window.matchMedia("(hover: hover)").matches,
	)

	useEffect(() => {
		if (!isBrowser) return

		let isMounted = true

		const updateFromLenis = () => {
			const lenis = window.lenisInstance
			if (!lenis) return

			const state = window.lenisInstance?.isScrolling

			if (state === "smooth") {
				if (isMounted) setSmooth(true)
			} else if (state === "native") {
				if (isMounted) setSmooth(false)
			}
		}

		updateFromLenis()

		const lenis = window.lenisInstance
		lenis?.on("scroll", updateFromLenis)

		return () => {
			isMounted = false
			lenis?.off("scroll", updateFromLenis)
		}
	}, [])

	return smooth
}

declare global {
	interface Window {
		lenisInstance?: Lenis
	}
}

ScrollTrigger.config({
	ignoreMobileResize: true,
})

export const SmoothScrollStyle = (config: LenisOptions) => {
	const [lenis, setLenis] = useState<Lenis | undefined>(undefined)

	// we handle anchors, which conflicts with lenis
	if (config.anchors) throw new Error("don't configure lenis.anchors")

	useEffect(() => {
		function update(time: number) {
			lenis?.raf(time * 1000)
		}

		gsap.ticker.add(update)

		return () => gsap.ticker.remove(update)
	}, [lenis])

	useEffect(() => {
		window.lenisInstance = lenis
		if (!lenis) return

		let isMounted = true
		let resizeTimer: ReturnType<typeof setTimeout> | null = null
		let pollId: number | null = null

		// Refresh ScrollTrigger once resizing settles, waiting for any in-flight
		// scroll to stop first (refreshing mid-scroll would compute trigger
		// positions against a moving target). Debounced (200ms) rather than the
		// previous permanent per-frame poll: that poll re-armed on every single
		// "resize" event, so during a continuous window drag it called
		// ScrollTrigger.refresh() — which does a full-page layout/style
		// invalidation (GSAP's _refresh100vh pass) — on nearly every animation
		// frame for the whole duration of the drag. On DOM-heavy pages (e.g.
		// comps, with its live map + many photo cards) that single call alone
		// can exceed a 16ms frame budget, which is what made resizing feel like
		// it was "slowly catching up" instead of scaling smoothly.
		const doRefresh = () => {
			if (!isMounted) return
			if (lenis.velocity !== 0) {
				pollId = requestAnimationFrame(doRefresh)
				return
			}
			ScrollTrigger.refresh()
		}

		const onResize = () => {
			if (resizeTimer != null) clearTimeout(resizeTimer)
			resizeTimer = setTimeout(() => {
				resizeTimer = null
				doRefresh()
			}, 200)
		}

		const onChange = () => {
			const unlockers = locks.find(
				(lock) => lock.description === "scroll-unlock",
			)
			const lockers = locks.find((lock) => lock.description === "scroll-lock")

			if (unlockers) lenis.start()
			else if (lockers) lenis.stop()
			else lenis.start()
		}

		onChange()

		locksChange.addEventListener("change", onChange)
		window.addEventListener("resize", onResize)

		return () => {
			isMounted = false
			if (resizeTimer != null) clearTimeout(resizeTimer)
			if (pollId != null) cancelAnimationFrame(pollId)
			locksChange.removeEventListener("change", onChange)
			window.removeEventListener("resize", onResize)
		}
	}, [lenis])

	return (
		<ReactLenis
			root
			ref={(ref: LenisRef) => {
				if (ref?.lenis !== lenis) ref?.lenis?.stop()
				setLenis(ref?.lenis)
			}}
			options={{
				...config,
				autoRaf: false,
			}}
		/>
	)
}
