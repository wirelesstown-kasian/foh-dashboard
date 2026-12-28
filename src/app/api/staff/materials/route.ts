import { managerId } from '@/lib/onboarding'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
export async function GET() {
  if (!(await managerId())) return Response.json({ error: 'Manager access required' }, { status: 403 })
  const result = await supabaseAdmin
    .from('onboarding_materials')
    .select('id,title,kind,version,is_current,file_name')
    .order('created_at', { ascending: false })
  if (result.error) return Response.json({ error: 'Unable to read materials' }, { status: 500 })
  return Response.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } })
}
