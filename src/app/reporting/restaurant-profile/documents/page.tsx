import { redirect } from 'next/navigation'
import { managerId } from '@/lib/onboarding'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { AdminSubpageHeader } from '@/components/layout/AdminSubpageHeader'
import Library from '@/components/closing/Library'
export default async function DocumentLibrary() {
  if (!(await managerId())) redirect('/admin')
  const result = await supabaseAdmin
    .from('onboarding_materials')
    .select('id,title,kind,version,is_current,file_name')
    .order('created_at', { ascending: false })
  return (
    <div className="p-6">
      <AdminSubpageHeader
        title="Document library"
        backHref="/reporting/restaurant-profile"
        backLabel="Restaurant Profile"
      />
      {result.error ? <p role="alert">Could not load documents.</p> : <Library initial={result.data} />}
    </div>
  )
}
