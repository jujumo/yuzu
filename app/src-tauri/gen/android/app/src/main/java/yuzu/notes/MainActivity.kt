package yuzu.notes

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Android draws the application under the status bar, the navigation bar and the
    // keyboard: keep the webview clear of them, whatever the webview knows about it.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { view, insets ->
      val covered = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(covered.left, covered.top, covered.right, covered.bottom)
      WindowInsetsCompat.CONSUMED
    }
    askForTheLocalNetwork()
  }

  // Since Android 17, an application reaches the machines of the local network only if
  // the user allows it: until then, connecting to a server there times out. Asked on
  // opening, since the server's address is not known to this side.
  private fun askForTheLocalNetwork() {
    if (Build.VERSION.SDK_INT < 37) return
    val permission = Manifest.permission.ACCESS_LOCAL_NETWORK
    if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(permission), 0)
  }
}
