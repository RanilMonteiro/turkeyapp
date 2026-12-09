import RequirePermission from '../../../../components/RequirePermission';
import OvertimeFormScreen from '../../../../components/OvertimeFormScreen';

// Admin / HR: fill in an overtime form for a technician (pick the person first).
export default function Page() {
  return (
    <RequirePermission permission="view_callouts" name="Overtime Form">
      <OvertimeFormScreen mode="admin" />
    </RequirePermission>
  );
}
