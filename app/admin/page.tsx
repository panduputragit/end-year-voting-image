import { getAdminData } from '@/app/actions';
import AdminPanel from '@/components/admin-panel';

export const instant = false;

export default async function AdminPage() {
  const data = await getAdminData();
  return <AdminPanel data={data} />;
}
