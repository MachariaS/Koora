'use client';

import { UserProfile } from '@clerk/nextjs';
import { dark } from '@clerk/themes';

export default function ProfilePage() {
  return (
    <main className="space-y-6">
      <section>
        <h2 className="text-2xl font-bold text-white">Account</h2>
        <p className="mt-1 text-sm text-neutral-400">
          Manage your profile, email, connected accounts, and security settings.
        </p>
      </section>

      <div className="w-full">
        <UserProfile
          appearance={{
            baseTheme: dark,
            variables: {
              colorBackground: '#171717',        // neutral-900 — visible card
              colorInputBackground: '#262626',   // neutral-800
              colorInputText: '#f5f5f5',
              colorText: '#f5f5f5',              // near-white body text
              colorTextSecondary: '#a3a3a3',     // neutral-400 — readable subtitles
              colorNeutral: '#d4d4d4',
              colorPrimary: '#14b8a6',           // teal-500
              colorDanger: '#f87171',
              borderRadius: '0.75rem',
              fontFamily: 'inherit',
              fontSize: '14px',
            },
            elements: {
              rootBox: 'w-full',
              card: [
                'w-full shadow-none rounded-2xl',
                'bg-neutral-900 border border-neutral-700',
              ].join(' '),
              // Left sidebar — distinct background so it stands out
              navbar: [
                'bg-neutral-800 border-r border-neutral-700',
                'rounded-l-2xl',
              ].join(' '),
              navbarMobileMenuButton: 'text-neutral-300',
              navbarButton: [
                'text-neutral-300 font-medium',
                'hover:bg-neutral-700 hover:text-white',
                'rounded-lg',
              ].join(' '),
              navbarButtonActive: 'bg-teal-500/15 text-teal-400 font-semibold',
              navbarButtonIcon: 'text-neutral-400',
              navbarButtonIconActive: 'text-teal-400',
              // Main content area
              pageScrollBox: 'p-6',
              headerTitle: 'text-white text-lg font-semibold',
              headerSubtitle: 'text-neutral-400 text-sm',
              // Form fields
              formFieldLabel: 'text-neutral-300 text-sm font-medium',
              formFieldInput: [
                'bg-neutral-800 border border-neutral-600',
                'text-white placeholder-neutral-500',
                'rounded-xl focus:border-teal-500 focus:ring-1 focus:ring-teal-500',
              ].join(' '),
              formFieldInputShowPasswordButton: 'text-neutral-400 hover:text-white',
              // Buttons
              formButtonPrimary: [
                'bg-teal-600 hover:bg-teal-500',
                'text-white rounded-full text-sm font-semibold',
                'transition-colors',
              ].join(' '),
              formButtonReset: 'text-neutral-400 hover:text-white text-sm',
              // Profile section items
              profileSectionTitle: 'text-neutral-200 font-semibold',
              profileSectionTitleText: 'text-neutral-200',
              profileSectionContent: 'text-neutral-300',
              profileSectionPrimaryButton: 'text-teal-400 hover:text-teal-300 font-medium',
              // Badges and pills
              badge: 'bg-teal-500/15 text-teal-400 border border-teal-500/30 text-xs',
              // Dividers
              dividerLine: 'bg-neutral-700',
              // Action rows
              accordionTriggerButton: 'text-neutral-200 hover:text-white',
            },
          }}
        />
      </div>
    </main>
  );
}
