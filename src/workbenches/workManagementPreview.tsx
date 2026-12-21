import {createRoot} from 'react-dom/client';
import '../styles.css';
import './workManagement.css';
import {WorkManagementWorkbench} from './WorkManagementWorkbench';

createRoot(document.getElementById('root')!).render(<WorkManagementWorkbench/>);
