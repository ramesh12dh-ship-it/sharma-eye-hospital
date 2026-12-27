'use client'

import { useState } from 'react'
import { createClient } from '@/utils/supabase/client'

export function GoogleSignInButton() {
  const [isLoading, setIsLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const handleGoogleSignIn = async () => {
    setIsLoading(true)
    setErrorMsg(null)

    const supabase = createClient()
    const redirectTo = `${window.location.origin}/auth/callback`
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        skipBrowserRedirect: true,
      },
    })

    if (error || !data?.url) {
      setErrorMsg(error?.message || 'Could not authenticate with Google')
      setIsLoading(false)
      return
    }

    window.location.assign(data.url)

    // If the embedded browser blocks the external OAuth redirect, avoid leaving
    // the button stuck indefinitely on "Redirecting to Google…".
    setTimeout(() => {
      setIsLoading(false)
      setErrorMsg(
        'Redirect to Google was blocked by this browser view. Open http://localhost:3000/login in Chrome/Edge, or sign in with email & password.',
      )
    }, 3000)
  }

  return (
    <div>
      <button
        type="button"
        onClick={handleGoogleSignIn}
        disabled={isLoading}
        className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-hairline bg-white/80 px-4 py-2.5 text-[13.5px] font-medium text-ink-800 transition-all hover:bg-white hover:shadow-sm disabled:opacity-60"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z" fill="#4285F4" />
          <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z" fill="#34A853" />
          <path d="M5.84 13.7a6.6 6.6 0 0 1 0-4.21V6.66H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z" fill="#FBBC05" />
          <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 6.66l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z" fill="#EA4335" />
        </svg>
        {isLoading ? 'Redirecting to Google…' : 'Continue with Google'}
      </button>
      {errorMsg && (
        <p
          role="status"
          className="mt-3 rounded-lg border border-coral-200 bg-coral-50 px-3.5 py-2.5 text-[12.5px] font-medium text-coral-700"
        >
          {errorMsg}
        </p>
      )}
    </div>
  )
}
