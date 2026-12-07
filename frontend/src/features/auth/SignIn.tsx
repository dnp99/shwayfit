import { type Auth, getRedirectResult, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, type User } from 'firebase/auth'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ThemeToggle } from '../../components/ThemeToggle'
import { beginFirebaseAuthSession, configureFirebaseAuthPersistence, getFirebaseAuth, restoreFirebaseAuthSession } from '../../lib/firebase'

function waitForAuthenticatedUser(auth: Auth, expectedUser: User) {
  return new Promise<void>((resolve) => {
    let unsubscribe: (() => void) | undefined
    let resolved = false
    unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser?.uid !== expectedUser.uid) return
      resolved = true
      unsubscribe?.()
      resolve()
    })
    if (resolved) unsubscribe()
  })
}

export function SignIn() {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [isCheckingRedirect, setIsCheckingRedirect] = useState(true)
  const [isTrustedDevice, setIsTrustedDevice] = useState(false)
  const isInteractiveSignIn = useRef(false)
  const isCompletingSignIn = useRef(false)
  const completeSignIn = useCallback(async (user: User, resetSessionDeadline = false) => {
    if (isCompletingSignIn.current) return
    isCompletingSignIn.current = true
    const token = await user.getIdToken()
    const response = await fetch('/api/v1/me', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!response.ok) {
      throw new Error('ShwayFit could not verify this sign-in. Please try again.')
    }
    await response.json()
    beginFirebaseAuthSession({ reset: resetSessionDeadline })
    // Keep the existing Firebase Auth instance alive through the handoff. A
    // document reload can observe the persistence store before it has flushed
    // the new Google session and incorrectly return the trainer to sign-in.
    navigate('/clients', { replace: true })
  }, [navigate])

  useEffect(() => {
    let active = true
    let unsubscribe = () => {}
    restoreFirebaseAuthSession()
      .then(async () => {
        const auth = getFirebaseAuth()
        // Firebase's redirect resolver must consume its pending result before
        // an auth observer initializes a no-user state on the return page.
        const redirectResult = await getRedirectResult(auth)
        if (redirectResult?.user) {
          await completeSignIn(redirectResult.user, true)
          return
        }
        unsubscribe = onAuthStateChanged(auth, (user) => {
          if (!active) return
          if (!user) {
            setIsCheckingRedirect(false)
            return
          }
          // Popup completion below waits for the same state transition before
          // navigating. Avoid two competing handoffs for one Google result.
          if (isInteractiveSignIn.current) return
          void completeSignIn(user).catch((caught: unknown) => {
            isCompletingSignIn.current = false
            if (active) setError(caught instanceof Error ? caught.message : 'Sign-in failed. Please try again.')
          }).finally(() => { if (active) setIsCheckingRedirect(false) })
        })
      })
      .catch((caught: unknown) => {
        isCompletingSignIn.current = false
        if (active) setError(caught instanceof Error ? caught.message : 'Sign-in failed. Please try again.')
      }).finally(() => {
        if (active) setIsCheckingRedirect(false)
      })
    return () => { active = false; unsubscribe() }
  }, [completeSignIn])

  async function signIn() {
    setError(null)
    setIsSigningIn(true)
    isInteractiveSignIn.current = true
    try {
      const auth = getFirebaseAuth()
      await configureFirebaseAuthPersistence(isTrustedDevice)
      const provider = new GoogleAuthProvider()
      // The helper now runs on our first-party Hosting domain, which lets the
      // popup hand its Firebase session back to this page. Redirect remains a
      // fallback only for browsers or content blockers that prevent popups.
      try {
        const credential = await signInWithPopup(auth, provider)
        // A popup result supplies a User before the shared Auth instance has
        // always notified new route subscribers. Wait for that notification so
        // the authenticated route cannot immediately observe `null` and loop.
        await waitForAuthenticatedUser(auth, credential.user)
        await completeSignIn(credential.user, true)
      } catch (popupError: unknown) {
        if (typeof popupError === 'object' && popupError !== null && 'code' in popupError && popupError.code === 'auth/popup-blocked') {
          await signInWithRedirect(auth, provider)
          return
        }
        throw popupError
      }
    } catch (caught) {
      isCompletingSignIn.current = false
      setError(caught instanceof Error ? caught.message : 'Sign-in failed. Please try again.')
    } finally {
      isInteractiveSignIn.current = false
      setIsSigningIn(false)
    }
  }

  return (
    <main className="sign-in-page">
      <header className="sign-in-header">
        <a className="brand" href="/" aria-label="ShwayFit home"><span className="brand-mark" aria-hidden="true">s</span><span>ShwayFit</span></a>
        <ThemeToggle />
      </header>
      <section className="sign-in-card" aria-labelledby="sign-in-title">
        <p className="eyebrow">TRAINER ACCESS</p>
        <h1 id="sign-in-title">Welcome to ShwayFit</h1>
        {isCheckingRedirect ? (
          <p>Checking your sign-in…</p>
        ) : (
          <>
            <p>Sign in with the Google account connected to your training business.</p>
            <label className="sign-in-trusted-device"><input checked={isTrustedDevice} onChange={(event) => setIsTrustedDevice(event.target.checked)} type="checkbox" /><span>Stay signed in on this personal device</span></label>
            <button className="button" type="button" onClick={signIn} disabled={isSigningIn}>
              {isSigningIn ? 'Signing in…' : 'Continue with Google'}
            </button>
          </>
        )}
        {error && <p className="sign-in-error" role="alert">{error}</p>}
      </section>
    </main>
  )
}
