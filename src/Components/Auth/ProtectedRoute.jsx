import {Navigate,useLocation} from 'react-router-dom';
import {useAuth} from '../../context/authContextValue';
export default function ProtectedRoute({children,admin=false}){
 const {session,profile,loading}=useAuth(),location=useLocation();
 if(loading)return <div role="status" style={{padding:24}}>جاري التحقق من الحساب...</div>;
 if(!session)return <Navigate to="/login" replace state={{from:location.pathname+location.search}}/>;
 if(!profile)return <div role="alert">لم يتم تحميل صلاحيات الحساب. أعد المحاولة.</div>;
 if(admin && profile.role!=='admin')return <Navigate to="/dashboard-student" replace/>;
 if(!admin && profile.role==='admin')return <Navigate to="/dashboard-master" replace/>;
 return children;
}
