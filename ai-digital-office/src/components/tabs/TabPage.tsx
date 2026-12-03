import { useStore } from '../../state/store';
import { TABS } from '../TopBar';
import { CommandTab, ProjectsTab, MeetingTab } from './WorkTabs';
import { StaffTab, KnowledgeTab, SkillsTab } from './OrgTabs';
import { ToolsTab, ArtifactsTab, CostsTab } from './DataTabs';
import { LectureTab, SettingsTab } from './LectureTabs';
import { StudioTab } from './StudioTab';

export function TabPage() {
  const tab = useStore((s) => s.tab);
  const label = TABS.find((t) => t.id === tab)?.label;
  const Comp = { command: CommandTab, studio: StudioTab, projects: ProjectsTab, staff: StaffTab, meeting: MeetingTab, knowledge: KnowledgeTab, tools: ToolsTab, skills: SkillsTab, artifacts: ArtifactsTab, costs: CostsTab, lecture: LectureTab, settings: SettingsTab, monitor: () => null }[tab];
  return (
    <div className="tab-page" role="region" aria-label={label}>
      <div className="tab-page-head">
        <h2>{label}</h2>
        <button className="ghost" onClick={() => useStore.getState().set({ tab: 'monitor' })}>✕ 닫고 사무실 보기</button>
      </div>
      <div className="tab-page-body"><Comp /></div>
    </div>
  );
}
