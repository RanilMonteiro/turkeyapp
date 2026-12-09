import RequirePermission from '../../../../components/RequirePermission';
import OvertimeFormScreen from '../../../../components/OvertimeFormScreen';

export default function Page() {
  return (
    <RequirePermission permission="view_callouts_tech" name="Overtime Form">
      <OvertimeFormScreen mode="technician" />
    </RequirePermission>
  );
}
