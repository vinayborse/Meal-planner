@echo off
echo Compiling Java source files...
if not exist "target\classes" mkdir "target\classes"
javac -cp "target\libs\*" -d target\classes src\main\java\com\gojo\recipemealplanner\*.java src\main\java\com\gojo\recipemealplanner\config\*.java src\main\java\com\gojo\recipemealplanner\controller\*.java src\main\java\com\gojo\recipemealplanner\model\*.java src\main\java\com\gojo\recipemealplanner\repository\*.java src\main\java\com\gojo\recipemealplanner\service\*.java
echo Copying resources...
xcopy /E /I /Y src\main\resources target\classes
echo Build finished successfully!
pause
