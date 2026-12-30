import { redirect } from 'next/navigation'
import { AdminSubpageHeader } from '@/components/layout/AdminSubpageHeader'
import { ReportingNav } from '@/components/reporting/ReportingNav'
import { RestaurantProfile } from '@/components/reporting/RestaurantProfile'
import { managerId } from '@/lib/onboarding'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export default async function RestaurantProfilePage() {
  if (!(await managerId())) redirect('/admin')
  const { data, error } = await supabaseAdmin
    .from('onboarding_company')
    .select('legal_name,dba,street,city,state,postal_code,ein,records_email,updated_at')
    .eq('id', true)
    .single()

  return (
    <div className="p-6">
      <AdminSubpageHeader title="Restaurant Profile" subtitle="Business details shared with Onboarding." />
      <ReportingNav />
      <div className="max-w-3xl">
        {error || !data ? (
          <p role="alert">Could not load the restaurant profile. Refresh to try again.</p>
        ) : (
          <RestaurantProfile initial={data} key={data.updated_at} />
        )}
      </div>
    </div>
  )
}
